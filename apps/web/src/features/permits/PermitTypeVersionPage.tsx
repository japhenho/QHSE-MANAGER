import {
  formatDateTime,
  PERMISSION_KEYS,
  type PermissionKey,
  PERMIT_APPROVAL_STEPS_MAX,
  PERMIT_APPROVERS_PER_STEP_MAX,
  PERMIT_DEFAULT_APPROVAL_PERMISSION,
  PERMIT_DURATION_MAX_HOURS,
  PERMIT_EXTENSIONS_MAX,
  PERMIT_REQUIRED_QUALIFICATIONS_MAX,
  PERMIT_TYPE_REASON_MAX_LENGTH,
  PERMIT_TYPE_VERSION_ACTIONS_REQUIRING_REASON,
  type PermitApprovalStep,
  permitApprovalCount,
  type PermitTypeDefinition,
  type PermitTypeGap,
  type PermitTypeVersionAction,
  type PermitTypeVersionView,
} from '@qhse/shared';
import type { TFunction } from 'i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import {
  Badge,
  Button,
  buttonClasses,
  Card,
  Checkbox,
  Dialog,
  Notice,
  PageHeader,
  SelectField,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { permitTypePath } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import { PERMISSION_LABELS } from '../access/labels';
import { applyVersionTransition, getOptions, getVersion, permitTypeKeys, updateDraft } from './api';
import { describePermitTypeError } from './errors';
import { Item, VersionStatusBadge } from './PermitTypePage';
import { placeName, zoneOf } from './PermitTypesPage';

/** `/permit-types/:id/versions/:versionId`: a version, edited while it is a draft. */
export default function PermitTypeVersionPage() {
  const { t } = useTranslation();
  const { id = '', versionId = '' } = useParams();
  const locale = getCurrentLocale();
  const version = useQuery({
    queryKey: permitTypeKeys.version(id, versionId),
    queryFn: ({ signal }) => getVersion(id, versionId, signal),
    // The editor is filled once from this data: never refresh it under the user.
    staleTime: Infinity,
  });
  const data = version.data;
  const title = data
    ? t('permitTypes.versionTitle', {
        type: `${data.code} — ${data.title[locale]}`,
        number: data.number,
      })
    : '…';
  usePageTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <Link to={permitTypePath(id)} className={buttonClasses({ variant: 'secondary' })}>
            {t('permitTypes.backToType')}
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
            <ActionsCard version={data} />
            {data.canEdit ? (
              <DraftEditor key={String(data.version)} version={data} />
            ) : (
              <ReadOnly version={data} />
            )}
          </div>
        ) : null}
      </ListStates>
    </>
  );
}

/** Keeps every view of the type in step with what the server answered. */
function useVersionUpdated() {
  const queryClient = useQueryClient();
  return (updated: PermitTypeVersionView) => {
    queryClient.setQueryData(permitTypeKeys.version(updated.permitTypeId, updated.id), updated);
    void queryClient.invalidateQueries({ queryKey: permitTypeKeys.detail(updated.permitTypeId) });
    void queryClient.invalidateQueries({ queryKey: permitTypeKeys.history(updated.permitTypeId) });
    void queryClient.invalidateQueries({ queryKey: [...permitTypeKeys.all, 'list'] });
    // Publishing retired the version published before: its page must not show it in use.
    void queryClient.invalidateQueries({
      queryKey: [...permitTypeKeys.all, 'version', updated.permitTypeId],
      predicate: (query) => query.queryKey[3] !== updated.id,
    });
  };
}

function SummaryCard({ version }: { version: PermitTypeVersionView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const date = (iso: string) => formatDateTime(iso, { locale, timeZone: zoneOf(version) });
  return (
    <Card>
      <div className="mb-4">
        <VersionStatusBadge status={version.status} />
      </div>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Item label={t('permitTypes.fields.place')}>{placeName(version.site, t)}</Item>
        <Item label={t('permitTypes.fields.createdBy')}>
          {t('permitTypes.fields.byOn', {
            email: version.createdBy,
            date: date(version.createdAt),
          })}
        </Item>
        {version.publishedAt ? (
          <Item label={t('permitTypes.fields.publishedAt')}>{date(version.publishedAt)}</Item>
        ) : null}
        {version.retiredAt ? (
          <Item label={t('permitTypes.fields.retiredAt')}>{date(version.retiredAt)}</Item>
        ) : null}
      </dl>
    </Card>
  );
}

export function describeGap(gap: PermitTypeGap, version: PermitTypeVersionView, t: TFunction) {
  switch (gap.kind) {
    case 'duplicate_approval':
      return t('permitTypes.gaps.duplicate_approval', { step: gap.step });
    case 'qualification_type': {
      const known = version.references.qualificationTypes.find((type) => type.id === gap.id);
      return known
        ? t('permitTypes.gaps.qualification_type_archived', { code: known.code })
        : t('permitTypes.gaps.qualification_type_unknown');
    }
    default:
      return t(`permitTypes.gaps.${gap.kind}`);
  }
}

/** What publication still needs, in words. */
function GapsNotice({ version }: { version: PermitTypeVersionView }) {
  const { t } = useTranslation();
  if (version.status !== 'DRAFT' || version.gaps.length === 0) return null;
  return (
    <Card title={t('permitTypes.gaps.title')}>
      <p className="mb-2">{t('permitTypes.gaps.intro', { count: version.gaps.length })}</p>
      <ul className="list-disc pl-5">
        {version.gaps.map((gap) => (
          <li key={JSON.stringify(gap)}>{describeGap(gap, version, t)}</li>
        ))}
      </ul>
    </Card>
  );
}

function ActionsCard({ version }: { version: PermitTypeVersionView }) {
  const { t } = useTranslation();
  const [transition, setTransition] = useState<PermitTypeVersionAction | null>(null);
  if (version.availableActions.length === 0) return null;
  return (
    <Card title={t('permitTypes.versionActions.title')}>
      <div className="flex flex-wrap gap-3">
        {version.availableActions.map((item) => (
          <Button
            key={item}
            variant={item === 'retire' ? 'secondary' : 'primary'}
            onClick={() => setTransition(item)}
          >
            {t(`permitTypes.versionActions.${item}.label`)}
          </Button>
        ))}
      </div>
      {transition ? (
        <TransitionDialog
          version={version}
          transition={transition}
          onClose={() => setTransition(null)}
        />
      ) : null}
    </Card>
  );
}

function TransitionDialog({
  version,
  transition,
  onClose,
}: {
  version: PermitTypeVersionView;
  transition: PermitTypeVersionAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const updated = useVersionUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const needsReason = PERMIT_TYPE_VERSION_ACTIONS_REQUIRING_REASON.includes(transition);
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const apply = useMutation({
    mutationFn: () => {
      const body = {
        action: transition,
        version: version.version,
        ...(needsReason ? { reason: reason.trim() } : {}),
      };
      return applyVersionTransition(
        version.permitTypeId,
        version.id,
        body,
        keys.keyFor(['transition', version.id, body]),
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
      title={t(`permitTypes.versionActions.${transition}.title`, { number: version.number })}
      description={t(`permitTypes.versionActions.${transition}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('permitTypes.cancel')}
          </Button>
          <Button
            loading={apply.isPending}
            onClick={() => {
              if (needsReason && !reason.trim()) {
                setShowErrors(true);
                return;
              }
              apply.mutate();
            }}
          >
            {t(`permitTypes.versionActions.${transition}.confirm`)}
          </Button>
        </>
      }
    >
      {needsReason ? (
        <TextAreaField
          label={t('permitTypes.actions.reason')}
          value={reason}
          rows={4}
          maxLength={PERMIT_TYPE_REASON_MAX_LENGTH}
          disabled={apply.isPending}
          error={showErrors && !reason.trim() ? t('permitTypes.actions.reasonMissing') : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      ) : null}
      <div role="alert">
        {apply.error ? (
          <Notice tone="danger">{describePermitTypeError(apply.error, t)}</Notice>
        ) : null}
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ reading

const yesNo = (value: boolean, t: TFunction) =>
  value ? t('permitTypes.editor.yes') : t('permitTypes.editor.no');

function ReadOnly({ version }: { version: PermitTypeVersionView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const { definition, references } = version;
  const { extensions, approvals } = definition;
  return (
    <>
      <Card title={t('permitTypes.editor.durationTitle')}>
        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
          <Item label={t('permitTypes.editor.maxDuration')}>
            {definition.maxDurationHours === null
              ? '—'
              : t('permitTypes.editor.hours', { count: definition.maxDurationHours })}
          </Item>
          <Item label={t('permitTypes.editor.extensions')}>
            {extensions.maxCount === 0 || extensions.maxHours === null
              ? t('permitTypes.editor.noExtension')
              : t('permitTypes.editor.extensionsValue', {
                  count: extensions.maxCount,
                  hours: extensions.maxHours,
                })}
          </Item>
        </dl>
      </Card>
      <Card title={t('permitTypes.editor.approvalsTitle')}>
        <ol className="mb-4 flex list-decimal flex-col gap-2 pl-5">
          {approvals.steps.map((step) => (
            <li key={step.id}>
              {t('permitTypes.editor.stepValue', {
                permission: t(PERMISSION_LABELS[step.permission]),
                count: step.count,
              })}
            </li>
          ))}
        </ol>
        <p>{t('permitTypes.editor.approversTotal', { count: permitApprovalCount(definition) })}</p>
        <p className="mt-2">
          {approvals.separationOfDuties
            ? t('permitTypes.editor.separationOn')
            : t('permitTypes.editor.separationOff')}
        </p>
      </Card>
      <Card title={t('permitTypes.editor.conditionsTitle')}>
        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
          <Item label={t('permitTypes.editor.qualifications')}>
            {references.qualificationTypes.length === 0 ? (
              t('permitTypes.editor.none')
            ) : (
              <ul className="flex flex-col gap-1">
                {references.qualificationTypes.map((type) => (
                  <li key={type.id}>
                    <span className="font-mono">{type.code}</span>
                    {type.labels[locale] ? ` — ${type.labels[locale]}` : ''}
                    {type.archived ? (
                      <>
                        {' '}
                        <Badge>{t('permitTypes.editor.archived')}</Badge>
                      </>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Item>
          <Item label={t('permitTypes.editor.checklist')}>
            {references.checklist
              ? `${references.checklist.number} — ${references.checklist.title[locale]}`
              : t('permitTypes.editor.none')}
          </Item>
          <Item label={t('permitTypes.editor.taskAnalysis')}>
            {yesNo(definition.taskAnalysisRequired, t)}
          </Item>
          <Item label={t('permitTypes.editor.lockout')}>
            {yesNo(definition.lockoutRequired, t)}
          </Item>
          <Item label={t('permitTypes.editor.contractors')}>
            {yesNo(definition.contractorsClearedRequired, t)}
          </Item>
        </dl>
      </Card>
    </>
  );
}

// ------------------------------------------------------------------ editing

const hoursOf = (text: string): number | null => {
  if (text.trim() === '') return null;
  const value = Number(text);
  return Number.isInteger(value) ? value : null;
};

/** Moves an item of a list one place up (-1) or down (+1). */
function moved<T>(items: readonly T[], index: number, step: -1 | 1): T[] {
  const target = index + step;
  if (target < 0 || target >= items.length) return [...items];
  const copy = [...items];
  const [item] = copy.splice(index, 1);
  if (item !== undefined) copy.splice(target, 0, item);
  return copy;
}

/**
 * Number of approvers of a step. What is typed is kept as text, so a value can be retyped
 * freely; the draft changes only with a whole number in range.
 */
function StepCountField({
  rank,
  count,
  disabled,
  onChange,
}: {
  rank: number;
  count: number;
  disabled: boolean;
  onChange: (count: number) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(String(count));
  const value = hoursOf(text);
  const valid = value !== null && value >= 1 && value <= PERMIT_APPROVERS_PER_STEP_MAX;
  return (
    <TextField
      type="number"
      inputMode="numeric"
      label={t('permitTypes.editor.stepCount', { rank })}
      min={1}
      max={PERMIT_APPROVERS_PER_STEP_MAX}
      value={text}
      disabled={disabled}
      error={
        valid
          ? undefined
          : t('permitTypes.editor.stepCountInvalid', { max: PERMIT_APPROVERS_PER_STEP_MAX })
      }
      onChange={(event) => {
        setText(event.target.value);
        const next = hoursOf(event.target.value);
        if (next !== null && next >= 1 && next <= PERMIT_APPROVERS_PER_STEP_MAX) onChange(next);
      }}
    />
  );
}

function DraftEditor({ version }: { version: PermitTypeVersionView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const updated = useVersionUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const initial = version.definition;
  const [definition, setDefinition] = useState<PermitTypeDefinition>(initial);
  const [maxHours, setMaxHours] = useState(String(initial.maxDurationHours ?? ''));
  const [extensionHours, setExtensionHours] = useState(String(initial.extensions.maxHours ?? ''));
  const dirty = JSON.stringify(definition) !== JSON.stringify(initial);
  const { blocker } = useUnsavedChangesWarning(dirty);
  const options = useQuery({
    queryKey: permitTypeKeys.options(version.site?.id ?? null),
    queryFn: ({ signal }) => getOptions(version.site?.id ?? null, signal),
  });
  const save = useMutation({
    mutationFn: () => {
      const body = { version: version.version, definition };
      return updateDraft(version.permitTypeId, version.id, body, keys.keyFor(['save', body]));
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
    },
  });
  const busy = save.isPending;
  const change = (patch: Partial<PermitTypeDefinition>) =>
    setDefinition((before) => ({ ...before, ...patch }));
  const setSteps = (steps: (current: PermitApprovalStep[]) => PermitApprovalStep[]) =>
    setDefinition((before) => ({
      ...before,
      approvals: { ...before.approvals, steps: steps(before.approvals.steps) },
    }));
  const setStep = (index: number, patch: Partial<PermitApprovalStep>) =>
    setSteps((steps) => steps.map((step, i) => (i === index ? { ...step, ...patch } : step)));
  const toggleType = (id: string, on: boolean) =>
    change({
      qualificationTypeIds: on
        ? [...definition.qualificationTypeIds, id]
        : definition.qualificationTypeIds.filter((item) => item !== id),
    });
  // A required type no longer offered (archived since) stays listed so it can be removed.
  const offered = options.data?.qualificationTypes ?? [];
  const stale = version.references.qualificationTypes.filter(
    (type) => !offered.some((item) => item.id === type.id),
  );
  const checklistOffered =
    definition.checklistTemplateId === null ||
    (options.data?.checklists ?? []).some((item) => item.id === definition.checklistTemplateId);

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty) save.mutate();
      }}
    >
      <UnsavedChangesDialog blocker={blocker} />
      <Card title={t('permitTypes.editor.durationTitle')}>
        <p className="mb-4 text-fg-muted">{t('permitTypes.editor.durationHint')}</p>
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField
            type="number"
            inputMode="numeric"
            label={t('permitTypes.editor.maxDurationHours')}
            min={1}
            max={PERMIT_DURATION_MAX_HOURS}
            value={maxHours}
            disabled={busy}
            onChange={(event) => {
              setMaxHours(event.target.value);
              change({ maxDurationHours: hoursOf(event.target.value) });
            }}
          />
          <TextField
            type="number"
            inputMode="numeric"
            label={t('permitTypes.editor.extensionCount')}
            min={0}
            max={PERMIT_EXTENSIONS_MAX}
            value={String(definition.extensions.maxCount)}
            disabled={busy}
            onChange={(event) =>
              change({
                extensions: {
                  ...definition.extensions,
                  maxCount: hoursOf(event.target.value) ?? 0,
                },
              })
            }
          />
          <TextField
            type="number"
            inputMode="numeric"
            label={t('permitTypes.editor.extensionHours')}
            min={1}
            max={PERMIT_DURATION_MAX_HOURS}
            value={extensionHours}
            disabled={busy}
            onChange={(event) => {
              setExtensionHours(event.target.value);
              change({
                extensions: { ...definition.extensions, maxHours: hoursOf(event.target.value) },
              });
            }}
          />
        </div>
      </Card>

      <Card
        title={t('permitTypes.editor.approvalsTitle')}
        aside={
          <Button
            variant="secondary"
            disabled={busy || definition.approvals.steps.length >= PERMIT_APPROVAL_STEPS_MAX}
            onClick={() =>
              setSteps((steps) => [
                ...steps,
                { id: newClientId(), permission: PERMIT_DEFAULT_APPROVAL_PERMISSION, count: 1 },
              ])
            }
          >
            {t('permitTypes.editor.addStep')}
          </Button>
        }
      >
        <p className="mb-4 text-fg-muted">{t('permitTypes.editor.approvalsHint')}</p>
        {definition.approvals.steps.length === 0 ? (
          <p className="mb-4 text-fg-muted">{t('permitTypes.editor.noStep')}</p>
        ) : null}
        <ol className="flex flex-col gap-4">
          {definition.approvals.steps.map((step, index) => {
            const rank = index + 1;
            return (
              <li key={step.id} className="flex flex-col gap-3 border-t border-line pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">{t('permitTypes.editor.stepNumber', { rank })}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      disabled={busy || index === 0}
                      aria-label={t('permitTypes.editor.moveStepUp', { rank })}
                      onClick={() => setSteps((steps) => moved(steps, index, -1))}
                    >
                      {t('permitTypes.editor.up')}
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={busy || index === definition.approvals.steps.length - 1}
                      aria-label={t('permitTypes.editor.moveStepDown', { rank })}
                      onClick={() => setSteps((steps) => moved(steps, index, 1))}
                    >
                      {t('permitTypes.editor.down')}
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={busy}
                      aria-label={t('permitTypes.editor.removeStep', { rank })}
                      onClick={() => setSteps((steps) => steps.filter((_, i) => i !== index))}
                    >
                      {t('permitTypes.editor.remove')}
                    </Button>
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
                  <SelectField
                    label={t('permitTypes.editor.stepPermission', { rank })}
                    value={step.permission}
                    disabled={busy}
                    onChange={(event) =>
                      setStep(index, { permission: event.target.value as PermissionKey })
                    }
                  >
                    {PERMISSION_KEYS.map((key) => (
                      <option key={key} value={key}>
                        {t(PERMISSION_LABELS[key])}
                      </option>
                    ))}
                  </SelectField>
                  <StepCountField
                    rank={rank}
                    count={step.count}
                    disabled={busy}
                    onChange={(count) => setStep(index, { count })}
                  />
                </div>
              </li>
            );
          })}
        </ol>
        <Checkbox
          className="mt-4"
          label={t('permitTypes.editor.separation')}
          description={t('permitTypes.editor.separationHint')}
          checked={definition.approvals.separationOfDuties}
          disabled={busy}
          onChange={(event) =>
            change({
              approvals: { ...definition.approvals, separationOfDuties: event.target.checked },
            })
          }
        />
      </Card>

      <Card title={t('permitTypes.editor.conditionsTitle')}>
        <ListStates
          isPending={options.isPending}
          error={options.error}
          isEmpty={false}
          emptyTitle=""
          onRetry={() => void options.refetch()}
        >
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-2 font-semibold">{t('permitTypes.editor.qualifications')}</legend>
            {offered.length === 0 && stale.length === 0 ? (
              <p className="text-fg-muted">{t('permitTypes.editor.noQualificationType')}</p>
            ) : null}
            {[...offered.map((type) => ({ ...type, archived: false })), ...stale].map((type) => {
              const checked = definition.qualificationTypeIds.includes(type.id);
              return (
                <Checkbox
                  key={type.id}
                  label={`${type.code}${type.labels[locale] ? ` — ${type.labels[locale]}` : ''}`}
                  description={type.archived ? t('permitTypes.editor.archived') : undefined}
                  checked={checked}
                  disabled={
                    busy ||
                    (!checked &&
                      (type.archived ||
                        definition.qualificationTypeIds.length >=
                          PERMIT_REQUIRED_QUALIFICATIONS_MAX))
                  }
                  onChange={(event) => toggleType(type.id, event.target.checked)}
                />
              );
            })}
          </fieldset>
          <SelectField
            className="mt-4"
            label={t('permitTypes.editor.checklist')}
            hint={t('permitTypes.editor.checklistHint')}
            value={definition.checklistTemplateId ?? ''}
            disabled={busy}
            onChange={(event) => change({ checklistTemplateId: event.target.value || null })}
          >
            <option value="">{t('permitTypes.editor.none')}</option>
            {(options.data?.checklists ?? []).map((checklist) => (
              <option key={checklist.id} value={checklist.id}>
                {`${checklist.number} — ${checklist.title[locale]}`}
              </option>
            ))}
            {!checklistOffered && definition.checklistTemplateId ? (
              <option value={definition.checklistTemplateId}>
                {version.references.checklist
                  ? `${version.references.checklist.number} — ${t('permitTypes.editor.unavailable')}`
                  : t('permitTypes.editor.unavailable')}
              </option>
            ) : null}
          </SelectField>
          <div className="mt-4 flex flex-col gap-1">
            <Checkbox
              label={t('permitTypes.editor.taskAnalysis')}
              description={t('permitTypes.editor.taskAnalysisHint')}
              checked={definition.taskAnalysisRequired}
              disabled={busy}
              onChange={(event) => change({ taskAnalysisRequired: event.target.checked })}
            />
            <Checkbox
              label={t('permitTypes.editor.lockout')}
              description={t('permitTypes.editor.lockoutHint')}
              checked={definition.lockoutRequired}
              disabled={busy}
              onChange={(event) => change({ lockoutRequired: event.target.checked })}
            />
            <Checkbox
              label={t('permitTypes.editor.contractors')}
              description={t('permitTypes.editor.contractorsHint')}
              checked={definition.contractorsClearedRequired}
              disabled={busy}
              onChange={(event) => change({ contractorsClearedRequired: event.target.checked })}
            />
          </div>
        </ListStates>
      </Card>

      <div role="alert">
        {save.error ? (
          <Notice tone="danger">{describePermitTypeError(save.error, t)}</Notice>
        ) : null}
      </div>
      <div>
        <Button type="submit" loading={busy} disabled={!dirty}>
          {t('permitTypes.editor.save')}
        </Button>
      </div>
    </form>
  );
}
