import {
  CHECKLIST_POINT_LABEL_MAX_LENGTH,
  CHECKLIST_POINTS_MAX,
  CHECKLIST_POINTS_PER_SECTION_MAX,
  CHECKLIST_REASON_MAX_LENGTH,
  CHECKLIST_RESPONSE_TYPES,
  CHECKLIST_SECTION_LABEL_MAX_LENGTH,
  CHECKLIST_SECTIONS_MAX,
  CHECKLIST_UNIT_MAX_LENGTH,
  CHECKLIST_VERSION_ACTIONS_REQUIRING_REASON,
  type ChecklistDefinition,
  type ChecklistGap,
  type ChecklistPoint,
  type ChecklistResponse,
  type ChecklistResponseType,
  type ChecklistSection,
  type ChecklistVersionAction,
  type ChecklistVersionView,
  checklistPointCount,
  formatDateTime,
  SUPPORTED_LOCALES,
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
import { checklistPath } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import { applyVersionTransition, checklistKeys, getVersion, updateDraft } from './api';
import { Item, VersionStatusBadge, zoneOf } from './ChecklistPage';
import { emptyLabels, placeName, textIn } from './ChecklistsPage';
import { describeChecklistError } from './errors';

const GAPS_SHOWN = 12;

/** `/checklists/:id/versions/:versionId`: a version, edited while it is a draft. */
export default function ChecklistVersionPage() {
  const { t } = useTranslation();
  const { id = '', versionId = '' } = useParams();
  const locale = getCurrentLocale();
  const version = useQuery({
    queryKey: checklistKeys.version(id, versionId),
    queryFn: ({ signal }) => getVersion(id, versionId, signal),
    // The editor is filled once from this data: never refresh it under the user.
    staleTime: Infinity,
  });
  const data = version.data;
  const title = data
    ? t('checklists.versionTitle', {
        checklist: `${data.checklistNumber} — ${textIn(data.title, locale, '')}`,
        number: data.number,
      })
    : '…';
  usePageTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <Link to={checklistPath(id)} className={buttonClasses({ variant: 'secondary' })}>
            {t('checklists.backToChecklist')}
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
              <ReadOnly definition={data.definition} />
            )}
          </div>
        ) : null}
      </ListStates>
    </>
  );
}

/** Keeps every view of the template in step with what the server answered. */
function useVersionUpdated() {
  const queryClient = useQueryClient();
  return (updated: ChecklistVersionView) => {
    queryClient.setQueryData(checklistKeys.version(updated.checklistId, updated.id), updated);
    void queryClient.invalidateQueries({ queryKey: checklistKeys.detail(updated.checklistId) });
    void queryClient.invalidateQueries({ queryKey: checklistKeys.history(updated.checklistId) });
    void queryClient.invalidateQueries({ queryKey: [...checklistKeys.all, 'list'] });
    // Publishing retired the version published before: its page must not show it in use.
    void queryClient.invalidateQueries({
      queryKey: [...checklistKeys.all, 'version', updated.checklistId],
      predicate: (query) => query.queryKey[3] !== updated.id,
    });
  };
}

function SummaryCard({ version }: { version: ChecklistVersionView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const date = (iso: string) => formatDateTime(iso, { locale, timeZone: zoneOf(version) });
  return (
    <Card>
      <div className="mb-4">
        <VersionStatusBadge status={version.status} />
      </div>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Item label={t('checklists.fields.place')}>{placeName(version.site, t)}</Item>
        <Item label={t('checklists.fields.content')}>
          {t('checklists.fields.contentValue', {
            sections: version.definition.sections.length,
            count: checklistPointCount(version.definition),
          })}
        </Item>
        <Item label={t('checklists.fields.createdBy')}>
          {t('checklists.fields.byOn', { email: version.createdBy, date: date(version.createdAt) })}
        </Item>
        {version.publishedAt ? (
          <Item label={t('checklists.fields.publishedAt')}>{date(version.publishedAt)}</Item>
        ) : null}
        {version.retiredAt ? (
          <Item label={t('checklists.fields.retiredAt')}>{date(version.retiredAt)}</Item>
        ) : null}
      </dl>
    </Card>
  );
}

export function describeGap(gap: ChecklistGap, t: TFunction): string {
  switch (gap.kind) {
    case 'no_points':
      return t('checklists.gaps.no_points');
    case 'empty_section':
      return t('checklists.gaps.empty_section', { section: gap.section });
    case 'bounds':
      return t('checklists.gaps.bounds', { section: gap.section, point: gap.point });
    case 'label': {
      const language = t(`checklists.languages.${gap.locale}`);
      return gap.point === null
        ? t('checklists.gaps.sectionLabel', { section: gap.section, language })
        : t('checklists.gaps.pointLabel', { section: gap.section, point: gap.point, language });
    }
  }
}

/** What publication still needs, in words. */
function GapsNotice({ version }: { version: ChecklistVersionView }) {
  const { t } = useTranslation();
  if (version.status !== 'DRAFT' || version.gaps.length === 0) return null;
  const shown = version.gaps.slice(0, GAPS_SHOWN);
  return (
    <Card title={t('checklists.gaps.title')}>
      <p className="mb-2">{t('checklists.gaps.intro', { count: version.gaps.length })}</p>
      <ul className="list-disc pl-5">
        {shown.map((gap) => (
          <li key={JSON.stringify(gap)}>{describeGap(gap, t)}</li>
        ))}
      </ul>
      {version.gaps.length > shown.length ? (
        <p className="mt-2">
          {t('checklists.gaps.more', { count: version.gaps.length - shown.length })}
        </p>
      ) : null}
    </Card>
  );
}

function ActionsCard({ version }: { version: ChecklistVersionView }) {
  const { t } = useTranslation();
  const [transition, setTransition] = useState<ChecklistVersionAction | null>(null);
  if (version.availableActions.length === 0) return null;
  return (
    <Card title={t('checklists.versionActions.title')}>
      <div className="flex flex-wrap gap-3">
        {version.availableActions.map((item) => (
          <Button
            key={item}
            variant={item === 'retire' ? 'secondary' : 'primary'}
            onClick={() => setTransition(item)}
          >
            {t(`checklists.versionActions.${item}.label`)}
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
  version: ChecklistVersionView;
  transition: ChecklistVersionAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const updated = useVersionUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const needsReason = CHECKLIST_VERSION_ACTIONS_REQUIRING_REASON.includes(transition);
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
        version.checklistId,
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
      title={t(`checklists.versionActions.${transition}.title`, { number: version.number })}
      description={t(`checklists.versionActions.${transition}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('checklists.cancel')}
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
            {t(`checklists.versionActions.${transition}.confirm`)}
          </Button>
        </>
      }
    >
      {needsReason ? (
        <TextAreaField
          label={t('checklists.actions.reason')}
          value={reason}
          rows={4}
          maxLength={CHECKLIST_REASON_MAX_LENGTH}
          disabled={apply.isPending}
          error={showErrors && !reason.trim() ? t('checklists.actions.reasonMissing') : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      ) : null}
      <div role="alert">
        {apply.error ? (
          <Notice tone="danger">{describeChecklistError(apply.error, t)}</Notice>
        ) : null}
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ reading

/** How a point is answered, in words. */
function responseText(response: ChecklistResponse, t: TFunction): string {
  if (response.type !== 'NUMBER') return t(`checklists.responses.${response.type}`);
  const parts = [t('checklists.responses.NUMBER')];
  if (response.unit) parts.push(t('checklists.responses.unit', { unit: response.unit }));
  if (response.min !== null) parts.push(t('checklists.responses.min', { value: response.min }));
  if (response.max !== null) parts.push(t('checklists.responses.max', { value: response.max }));
  return parts.join(' · ');
}

function ReadOnly({ definition }: { definition: ChecklistDefinition }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  if (definition.sections.length === 0) {
    return (
      <Card>
        <p className="text-fg-muted">{t('checklists.editor.noSections')}</p>
      </Card>
    );
  }
  return (
    <>
      {definition.sections.map((section, s) => (
        <Card
          key={section.id}
          title={t('checklists.editor.sectionTitle', {
            rank: s + 1,
            label: textIn(section.labels, locale, '—'),
          })}
        >
          {section.points.length === 0 ? (
            <p className="text-fg-muted">{t('checklists.editor.noPoints')}</p>
          ) : (
            <ol className="flex flex-col gap-4">
              {section.points.map((point, p) => (
                <li key={point.id} className="flex flex-col gap-2 border-b border-line pb-4">
                  <p className="font-medium break-words text-fg">
                    <span className="font-mono text-fg-muted">
                      {s + 1}.{p + 1}
                    </span>{' '}
                    {textIn(point.labels, locale, '—')}
                  </p>
                  <p className="text-sm text-fg-muted">{responseText(point.response, t)}</p>
                  <div className="flex flex-wrap gap-2">
                    {point.required ? (
                      <Badge tone="info">{t('checklists.editor.requiredBadge')}</Badge>
                    ) : (
                      <Badge>{t('checklists.editor.optionalBadge')}</Badge>
                    )}
                    {point.photoRequired ? (
                      <Badge tone="info">{t('checklists.editor.photoBadge')}</Badge>
                    ) : null}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Card>
      ))}
    </>
  );
}

// ------------------------------------------------------------------ editing

function newPoint(): ChecklistPoint {
  return {
    id: newClientId(),
    labels: emptyLabels(),
    response: { type: 'CONFORMITY' },
    required: true,
    photoRequired: false,
  };
}

function newSection(): ChecklistSection {
  return { id: newClientId(), labels: emptyLabels(), points: [newPoint()] };
}

function responseOf(type: ChecklistResponseType): ChecklistResponse {
  return type === 'NUMBER' ? { type, unit: '', min: null, max: null } : { type };
}

/** Moves an item of a list one place up (-1) or down (+1). */
function moved<T>(items: readonly T[], index: number, step: -1 | 1): T[] {
  const target = index + step;
  if (target < 0 || target >= items.length) return [...items];
  const copy = [...items];
  const [item] = copy.splice(index, 1);
  if (item !== undefined) copy.splice(target, 0, item);
  return copy;
}

const bound = (text: string): number | null => {
  if (text.trim() === '') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
};

function DraftEditor({ version }: { version: ChecklistVersionView }) {
  const { t } = useTranslation();
  const updated = useVersionUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const initial = version.definition;
  const [definition, setDefinition] = useState(initial);
  const dirty = JSON.stringify(definition) !== JSON.stringify(initial);
  const { blocker } = useUnsavedChangesWarning(dirty);
  const total = checklistPointCount(definition);
  const save = useMutation({
    mutationFn: () => {
      const body = { version: version.version, definition };
      return updateDraft(version.checklistId, version.id, body, keys.keyFor(['save', body]));
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
    },
  });
  const busy = save.isPending;

  const setSections = (change: (sections: ChecklistSection[]) => ChecklistSection[]) =>
    setDefinition((before) => ({ sections: change(before.sections) }));
  const setSection = (index: number, change: (section: ChecklistSection) => ChecklistSection) =>
    setSections((sections) => sections.map((item, i) => (i === index ? change(item) : item)));
  const setPoint = (s: number, p: number, change: Partial<ChecklistPoint>) =>
    setSection(s, (section) => ({
      ...section,
      points: section.points.map((item, i) => (i === p ? { ...item, ...change } : item)),
    }));
  const language = (locale: string) => t(`checklists.languages.${locale as 'fr'}`);

  return (
    <>
      <UnsavedChangesDialog blocker={blocker} />
      <Card title={t('checklists.editor.title')}>
        <p className="text-fg-muted">{t('checklists.editor.hint')}</p>
      </Card>
      {definition.sections.map((section, s) => (
        <Card
          key={section.id}
          title={t('checklists.editor.sectionNumber', { rank: s + 1 })}
          aside={
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                disabled={busy || s === 0}
                aria-label={t('checklists.editor.moveSectionUp', { rank: s + 1 })}
                onClick={() => setSections((sections) => moved(sections, s, -1))}
              >
                {t('checklists.editor.up')}
              </Button>
              <Button
                variant="secondary"
                disabled={busy || s === definition.sections.length - 1}
                aria-label={t('checklists.editor.moveSectionDown', { rank: s + 1 })}
                onClick={() => setSections((sections) => moved(sections, s, 1))}
              >
                {t('checklists.editor.down')}
              </Button>
              <Button
                variant="secondary"
                disabled={busy}
                aria-label={t('checklists.editor.removeSection', { rank: s + 1 })}
                onClick={() => setSections((sections) => sections.filter((_, i) => i !== s))}
              >
                {t('checklists.editor.remove')}
              </Button>
            </div>
          }
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {SUPPORTED_LOCALES.map((locale) => (
              <TextField
                key={locale}
                label={t('checklists.editor.sectionLabel', {
                  rank: s + 1,
                  language: language(locale),
                })}
                value={section.labels[locale]}
                maxLength={CHECKLIST_SECTION_LABEL_MAX_LENGTH}
                disabled={busy}
                onChange={(event) =>
                  setSection(s, (item) => ({
                    ...item,
                    labels: { ...item.labels, [locale]: event.target.value },
                  }))
                }
              />
            ))}
          </div>
          <ol className="mt-6 flex flex-col gap-6">
            {section.points.map((point, p) => {
              const rank = `${String(s + 1)}.${String(p + 1)}`;
              const { response } = point;
              return (
                <li key={point.id} className="flex flex-col gap-3 border-t border-line pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold">{t('checklists.editor.pointNumber', { rank })}</p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="secondary"
                        disabled={busy || p === 0}
                        aria-label={t('checklists.editor.movePointUp', { rank })}
                        onClick={() =>
                          setSection(s, (item) => ({ ...item, points: moved(item.points, p, -1) }))
                        }
                      >
                        {t('checklists.editor.up')}
                      </Button>
                      <Button
                        variant="secondary"
                        disabled={busy || p === section.points.length - 1}
                        aria-label={t('checklists.editor.movePointDown', { rank })}
                        onClick={() =>
                          setSection(s, (item) => ({ ...item, points: moved(item.points, p, 1) }))
                        }
                      >
                        {t('checklists.editor.down')}
                      </Button>
                      <Button
                        variant="secondary"
                        disabled={busy}
                        aria-label={t('checklists.editor.removePoint', { rank })}
                        onClick={() =>
                          setSection(s, (item) => ({
                            ...item,
                            points: item.points.filter((_, i) => i !== p),
                          }))
                        }
                      >
                        {t('checklists.editor.remove')}
                      </Button>
                    </div>
                  </div>
                  {SUPPORTED_LOCALES.map((locale) => (
                    <TextAreaField
                      key={locale}
                      label={t('checklists.editor.pointLabel', {
                        rank,
                        language: language(locale),
                      })}
                      value={point.labels[locale]}
                      rows={2}
                      maxLength={CHECKLIST_POINT_LABEL_MAX_LENGTH}
                      disabled={busy}
                      onChange={(event) =>
                        setPoint(s, p, {
                          labels: { ...point.labels, [locale]: event.target.value },
                        })
                      }
                    />
                  ))}
                  <SelectField
                    label={t('checklists.editor.responseType', { rank })}
                    value={response.type}
                    disabled={busy}
                    onChange={(event) =>
                      setPoint(s, p, {
                        response: responseOf(event.target.value as ChecklistResponseType),
                      })
                    }
                  >
                    {CHECKLIST_RESPONSE_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {t(`checklists.responses.${type}`)}
                      </option>
                    ))}
                  </SelectField>
                  {response.type === 'NUMBER' ? (
                    <div className="grid gap-3 sm:grid-cols-3">
                      <TextField
                        label={t('checklists.editor.unit', { rank })}
                        value={response.unit}
                        maxLength={CHECKLIST_UNIT_MAX_LENGTH}
                        disabled={busy}
                        onChange={(event) =>
                          setPoint(s, p, { response: { ...response, unit: event.target.value } })
                        }
                      />
                      <TextField
                        label={t('checklists.editor.min', { rank })}
                        type="number"
                        inputMode="decimal"
                        value={response.min ?? ''}
                        disabled={busy}
                        onChange={(event) =>
                          setPoint(s, p, {
                            response: { ...response, min: bound(event.target.value) },
                          })
                        }
                      />
                      <TextField
                        label={t('checklists.editor.max', { rank })}
                        type="number"
                        inputMode="decimal"
                        value={response.max ?? ''}
                        error={
                          response.min !== null &&
                          response.max !== null &&
                          response.min > response.max
                            ? t('checklists.editor.boundsError')
                            : undefined
                        }
                        disabled={busy}
                        onChange={(event) =>
                          setPoint(s, p, {
                            response: { ...response, max: bound(event.target.value) },
                          })
                        }
                      />
                    </div>
                  ) : null}
                  <Checkbox
                    label={t('checklists.editor.required', { rank })}
                    description={t('checklists.editor.requiredHint')}
                    checked={point.required}
                    disabled={busy}
                    onChange={(event) => setPoint(s, p, { required: event.target.checked })}
                  />
                  <Checkbox
                    label={t('checklists.editor.photoRequired', { rank })}
                    checked={point.photoRequired}
                    disabled={busy}
                    onChange={(event) => setPoint(s, p, { photoRequired: event.target.checked })}
                  />
                </li>
              );
            })}
          </ol>
          <div className="mt-4">
            <Button
              variant="secondary"
              disabled={
                busy ||
                section.points.length >= CHECKLIST_POINTS_PER_SECTION_MAX ||
                total >= CHECKLIST_POINTS_MAX
              }
              onClick={() =>
                setSection(s, (item) => ({ ...item, points: [...item.points, newPoint()] }))
              }
            >
              {t('checklists.editor.addPoint', { rank: s + 1 })}
            </Button>
          </div>
        </Card>
      ))}
      <div>
        <Button
          variant="secondary"
          disabled={
            busy ||
            definition.sections.length >= CHECKLIST_SECTIONS_MAX ||
            total >= CHECKLIST_POINTS_MAX
          }
          onClick={() => setSections((sections) => [...sections, newSection()])}
        >
          {t('checklists.editor.addSection')}
        </Button>
      </div>
      <div className="flex flex-col gap-3">
        <div role="alert">
          {save.error ? (
            <Notice tone="danger">{describeChecklistError(save.error, t)}</Notice>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button loading={busy} disabled={!dirty} onClick={() => save.mutate()}>
            {t('checklists.editor.save')}
          </Button>
          <p className="text-sm text-fg-muted" aria-live="polite">
            {dirty ? t('checklists.editor.unsaved') : t('checklists.editor.saved')}
          </p>
        </div>
      </div>
    </>
  );
}
