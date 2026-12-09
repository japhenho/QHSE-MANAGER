import {
  COMPLIANCE_CLAUSE_MAX_LENGTH,
  COMPLIANCE_LABEL_MAX_LENGTH,
  COMPLIANCE_REQUIREMENT_MAX_LENGTH,
  COMPLIANCE_REQUIREMENTS_MAX,
  type ComplianceGap,
  type ComplianceRequirement,
  type ComplianceVersionView,
} from '@qhse/shared';
import type { TFunction } from 'i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import {
  Button,
  buttonClasses,
  Card,
  Dialog,
  Notice,
  PageHeader,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { complianceFrameworkPath } from '../../app/navigation';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import { applyVersionTransition, complianceKeys, getVersion, updateDraft } from './api';
import { describeComplianceError } from './errors';
import { Item, useDate, VersionStatusBadge } from './FrameworkPage';

const GAPS_SHOWN = 12;

/** `/compliance-frameworks/:id/versions/:versionId`: a version, edited while it is a draft. */
export default function FrameworkVersionPage() {
  const { t } = useTranslation();
  const { id = '', versionId = '' } = useParams();
  const version = useQuery({
    queryKey: complianceKeys.version(id, versionId),
    queryFn: ({ signal }) => getVersion(id, versionId, signal),
    // The editor is filled once from this data: never refresh it under the user.
    staleTime: Infinity,
  });
  const data = version.data;
  const title = data
    ? t('compliance.versionTitle', {
        framework: `${data.frameworkCode} — ${data.frameworkTitle}`,
        number: data.number,
      })
    : '…';
  usePageTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <Link
            to={complianceFrameworkPath(id)}
            className={buttonClasses({ variant: 'secondary' })}
          >
            {t('compliance.backToFramework')}
          </Link>
        }
      />
      <ListStates
        isPending={version.isPending}
        error={version.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void version.refetch()}
      >
        {data ? (
          <div className="flex flex-col gap-6">
            <SummaryCard version={data} />
            <GapsNotice version={data} />
            <PublishCard version={data} />
            {data.canEdit ? (
              <DraftEditor key={String(data.version)} version={data} />
            ) : (
              <ReadOnly requirements={data.definition.requirements} />
            )}
          </div>
        ) : null}
      </ListStates>
    </>
  );
}

/** Keeps every view of the framework in step with what the server answered. */
function useVersionUpdated() {
  const queryClient = useQueryClient();
  return (updated: ComplianceVersionView) => {
    queryClient.setQueryData(complianceKeys.version(updated.frameworkId, updated.id), updated);
    void queryClient.invalidateQueries({ queryKey: complianceKeys.detail(updated.frameworkId) });
    void queryClient.invalidateQueries({ queryKey: complianceKeys.history(updated.frameworkId) });
    void queryClient.invalidateQueries({ queryKey: [...complianceKeys.all, 'frameworks'] });
    void queryClient.invalidateQueries({ queryKey: [...complianceKeys.all, 'register'] });
    // Publishing retired the version published before: its page must not show it in force.
    void queryClient.invalidateQueries({
      queryKey: [...complianceKeys.all, 'version', updated.frameworkId],
      predicate: (query) => query.queryKey[3] !== updated.id,
    });
  };
}

function SummaryCard({ version }: { version: ComplianceVersionView }) {
  const { t } = useTranslation();
  const date = useDate();
  return (
    <Card>
      <div className="mb-4">
        <VersionStatusBadge status={version.status} />
      </div>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Item label={t('compliance.fields.label')}>{version.label || '—'}</Item>
        <Item label={t('compliance.fields.requirements')}>
          {t('compliance.requirementCount', { count: version.definition.requirements.length })}
        </Item>
        <Item label={t('compliance.fields.createdBy')}>
          {t('compliance.fields.byOn', { email: version.createdBy, date: date(version.createdAt) })}
        </Item>
        {version.publishedAt ? (
          <Item label={t('compliance.fields.publishedAt')}>{date(version.publishedAt)}</Item>
        ) : null}
        {version.retiredAt ? (
          <Item label={t('compliance.fields.retiredAt')}>{date(version.retiredAt)}</Item>
        ) : null}
      </dl>
    </Card>
  );
}

export function describeGap(gap: ComplianceGap, t: TFunction): string {
  switch (gap.kind) {
    case 'label':
      return t('compliance.gaps.label');
    case 'no_requirements':
      return t('compliance.gaps.no_requirements');
    case 'clause':
      return t('compliance.gaps.clause', { rank: gap.requirement });
    case 'text':
      return t('compliance.gaps.text', { rank: gap.requirement });
  }
}

/** What publication still needs, in words. */
function GapsNotice({ version }: { version: ComplianceVersionView }) {
  const { t } = useTranslation();
  if (version.status !== 'DRAFT' || version.gaps.length === 0) return null;
  const shown = version.gaps.slice(0, GAPS_SHOWN);
  return (
    <Card title={t('compliance.gaps.title')}>
      <p className="mb-2">{t('compliance.gaps.intro', { count: version.gaps.length })}</p>
      <ul className="list-disc pl-5">
        {shown.map((gap) => (
          <li key={JSON.stringify(gap)}>{describeGap(gap, t)}</li>
        ))}
      </ul>
      {version.gaps.length > shown.length ? (
        <p className="mt-2">
          {t('compliance.gaps.more', { count: version.gaps.length - shown.length })}
        </p>
      ) : null}
    </Card>
  );
}

function PublishCard({ version }: { version: ComplianceVersionView }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!version.availableActions.includes('publish')) return null;
  return (
    <Card title={t('compliance.publish.title')}>
      <p className="mb-4 text-fg-muted">{t('compliance.publish.hint')}</p>
      <Button onClick={() => setOpen(true)}>{t('compliance.publish.label')}</Button>
      {open ? <PublishDialog version={version} onClose={() => setOpen(false)} /> : null}
    </Card>
  );
}

function PublishDialog({
  version,
  onClose,
}: {
  version: ComplianceVersionView;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const updated = useVersionUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const apply = useMutation({
    mutationFn: () => {
      const body = { action: 'publish' as const, version: version.version };
      return applyVersionTransition(
        version.frameworkId,
        version.id,
        body,
        keys.keyFor(['publish', version.id, body]),
      );
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
      onClose();
    },
  });
  return (
    <Dialog
      open
      title={t('compliance.publish.dialogTitle', { number: version.number })}
      description={t('compliance.publish.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('compliance.cancel')}
          </Button>
          <Button loading={apply.isPending} onClick={() => apply.mutate()}>
            {t('compliance.publish.confirm')}
          </Button>
        </>
      }
    >
      <div role="alert">
        {apply.error ? (
          <Notice tone="danger">{describeComplianceError(apply.error, t)}</Notice>
        ) : null}
      </div>
    </Dialog>
  );
}

function ReadOnly({ requirements }: { requirements: ComplianceRequirement[] }) {
  const { t } = useTranslation();
  return (
    <Card title={t('compliance.editor.requirements')}>
      {requirements.length === 0 ? (
        <p className="text-fg-muted">{t('compliance.editor.none')}</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {requirements.map((requirement) => (
            <li key={requirement.id} className="border-b border-line pb-3">
              <p className="font-mono text-sm text-fg-muted">{requirement.clause || '—'}</p>
              <p className="break-words whitespace-pre-wrap text-fg">{requirement.text || '—'}</p>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ editing

/** Moves an item of a list one place up (-1) or down (+1). */
function moved<T>(items: readonly T[], index: number, step: -1 | 1): T[] {
  const target = index + step;
  if (target < 0 || target >= items.length) return [...items];
  const copy = [...items];
  const [item] = copy.splice(index, 1);
  if (item !== undefined) copy.splice(target, 0, item);
  return copy;
}

function DraftEditor({ version }: { version: ComplianceVersionView }) {
  const { t } = useTranslation();
  const updated = useVersionUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const [label, setLabel] = useState(version.label);
  const [requirements, setRequirements] = useState(version.definition.requirements);
  const dirty =
    label !== version.label ||
    JSON.stringify(requirements) !== JSON.stringify(version.definition.requirements);
  const { blocker } = useUnsavedChangesWarning(dirty);
  const save = useMutation({
    mutationFn: () => {
      const body = { version: version.version, label, definition: { requirements } };
      return updateDraft(version.frameworkId, version.id, body, keys.keyFor(['save', body]));
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
    },
  });
  const busy = save.isPending;
  const setRequirement = (index: number, change: Partial<ComplianceRequirement>) =>
    setRequirements((items) =>
      items.map((item, i) => (i === index ? { ...item, ...change } : item)),
    );

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty) save.mutate();
      }}
    >
      <UnsavedChangesDialog blocker={blocker} />
      <Card title={t('compliance.editor.title')}>
        <p className="mb-4 text-fg-muted">{t('compliance.editor.hint')}</p>
        <TextField
          label={t('compliance.fields.label')}
          hint={t('compliance.fields.labelHint')}
          value={label}
          maxLength={COMPLIANCE_LABEL_MAX_LENGTH}
          disabled={busy}
          onChange={(event) => setLabel(event.target.value)}
        />
      </Card>
      <Card title={t('compliance.editor.requirements')}>
        {requirements.length === 0 ? (
          <p className="mb-4 text-fg-muted">{t('compliance.editor.none')}</p>
        ) : null}
        <ol className="flex flex-col gap-6">
          {requirements.map((requirement, index) => {
            const rank = index + 1;
            return (
              <li key={requirement.id} className="flex flex-col gap-3 border-b border-line pb-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">{t('compliance.editor.number', { rank })}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      disabled={busy || index === 0}
                      aria-label={t('compliance.editor.moveUp', { rank })}
                      onClick={() => setRequirements((items) => moved(items, index, -1))}
                    >
                      {t('compliance.editor.up')}
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={busy || index === requirements.length - 1}
                      aria-label={t('compliance.editor.moveDown', { rank })}
                      onClick={() => setRequirements((items) => moved(items, index, 1))}
                    >
                      {t('compliance.editor.down')}
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={busy}
                      aria-label={t('compliance.editor.removeOne', { rank })}
                      onClick={() =>
                        setRequirements((items) => items.filter((_, i) => i !== index))
                      }
                    >
                      {t('compliance.editor.remove')}
                    </Button>
                  </div>
                </div>
                <TextField
                  label={t('compliance.editor.clause', { rank })}
                  value={requirement.clause}
                  maxLength={COMPLIANCE_CLAUSE_MAX_LENGTH}
                  disabled={busy}
                  onChange={(event) => setRequirement(index, { clause: event.target.value })}
                />
                <TextAreaField
                  label={t('compliance.editor.text', { rank })}
                  value={requirement.text}
                  rows={3}
                  maxLength={COMPLIANCE_REQUIREMENT_MAX_LENGTH}
                  disabled={busy}
                  onChange={(event) => setRequirement(index, { text: event.target.value })}
                />
              </li>
            );
          })}
        </ol>
        <div className="mt-4">
          <Button
            variant="secondary"
            disabled={busy || requirements.length >= COMPLIANCE_REQUIREMENTS_MAX}
            onClick={() =>
              setRequirements((items) => [...items, { id: newClientId(), clause: '', text: '' }])
            }
          >
            {t('compliance.editor.add')}
          </Button>
        </div>
      </Card>
      <div role="alert">
        {save.error ? (
          <Notice tone="danger">{describeComplianceError(save.error, t)}</Notice>
        ) : null}
      </div>
      <div>
        <Button type="submit" loading={busy} disabled={!dirty}>
          {t('compliance.editor.save')}
        </Button>
      </div>
    </form>
  );
}
