import {
  type ChecklistDefinition,
  formatCalendarDate,
  formatDateTime,
  INSPECTION_ACTIONS_REQUIRING_REASON,
  INSPECTION_REASON_MAX_LENGTH,
  type InspectionAction,
  type InspectionAnswerView,
  inspectionBlockers,
  type InspectionPhotoView,
  type InspectionView,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import {
  Button,
  buttonClasses,
  Card,
  Dialog,
  Notice,
  PageHeader,
  SelectField,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { capaFromFindingPath, ROUTES } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import { SourceActions } from '../capa/SourceActions';
import { textIn } from '../checklists/ChecklistsPage';
import {
  applyInspectionTransition,
  getInspection,
  getInspectionHistory,
  getPlanningOptions,
  inspectionKeys,
  listPhotos,
  updateInspection,
} from './api';
import { describeInspectionError } from './errors';
import { InspectionOverdueBadge, InspectionStatusBadge } from './InspectionBadges';
import { PointCard } from './PointCard';

/**
 * `/inspections/:id`: the inspection, its checklist — answered point by point by the
 * inspector while in progress, read-only otherwise —, its findings and its history.
 */
export default function InspectionPage() {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const { id = '' } = useParams();
  const inspection = useQuery({
    queryKey: inspectionKeys.detail(id),
    queryFn: ({ signal }) => getInspection(id, signal),
  });
  const data = inspection.data;
  const title = data
    ? t('inspections.pageTitle', {
        number: data.number,
        title: textIn(data.template.title, locale, data.template.number),
      })
    : '…';
  usePageTitle(title);
  // One warning for the page (a router has one blocker): any input not saved yet.
  const [dirty, setDirty] = useState<ReadonlySet<string>>(new Set());
  const onDirtyChange = useCallback((key: string, value: boolean) => {
    setDirty((before) => {
      if (before.has(key) === value) return before;
      const next = new Set(before);
      if (value) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  const { blocker } = useUnsavedChangesWarning(dirty.size > 0);

  return (
    <>
      <UnsavedChangesDialog blocker={blocker} />
      <PageHeader
        title={title}
        actions={
          <Link to={ROUTES.inspections} className={buttonClasses({ variant: 'secondary' })}>
            {t('inspections.back')}
          </Link>
        }
      />
      <ListStates
        isPending={inspection.isPending}
        error={inspection.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void inspection.refetch()}
      >
        {data ? <InspectionBody inspection={data} onDirtyChange={onDirtyChange} /> : null}
      </ListStates>
    </>
  );
}

function InspectionBody({
  inspection,
  onDirtyChange,
}: {
  inspection: InspectionView;
  onDirtyChange: (key: string, dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  const started = inspection.checklist !== null && inspection.startedAt !== null;
  const photos = useQuery({
    queryKey: inspectionKeys.photos(inspection.id),
    queryFn: ({ signal }) => listPhotos(inspection.id, signal),
    enabled: started,
  });
  // What blocks completion, recomputed as answers and photos are saved.
  const blockers = useMemo(() => {
    if (inspection.status !== 'IN_PROGRESS' || !inspection.checklist || !photos.data) {
      return inspection.blockers;
    }
    const photographed = new Set(
      photos.data.items.filter((photo) => photo.archivedAt === null).map((photo) => photo.pointId),
    );
    return inspectionBlockers(
      inspection.checklist.definition,
      new Map(inspection.answers.map((saved) => [saved.pointId, saved.answer])),
      photographed,
    );
  }, [inspection, photos.data]);
  const actions: InspectionAction[] = [
    ...inspection.availableActions.filter((action) => action !== 'complete'),
    ...(inspection.status === 'IN_PROGRESS' && inspection.canAnswer && blockers.length === 0
      ? (['complete'] as const)
      : []),
  ];

  return (
    <div className="flex flex-col gap-6">
      <Summary inspection={inspection} />
      {inspection.canEdit ? (
        <PlanningCard
          key={`p:${String(inspection.version)}`}
          inspection={inspection}
          onDirtyChange={onDirtyChange}
        />
      ) : null}
      <ActionsCard inspection={inspection} actions={actions} blockers={blockers.length} />
      {inspection.checklist ? (
        <ChecklistCard
          inspection={inspection}
          definition={inspection.checklist.definition}
          blockers={blockers}
          photos={photos.data?.items ?? []}
          onDirtyChange={onDirtyChange}
        />
      ) : (
        <Notice tone="warning">{t('inspections.noVersion')}</Notice>
      )}
      <FindingsCard inspection={inspection} />
      <HistoryCard inspection={inspection} />
    </div>
  );
}

/** Keeps the screen in step with what the server answered. */
export function useInspectionUpdated() {
  const queryClient = useQueryClient();
  return (updated: InspectionView) => {
    queryClient.setQueryData(inspectionKeys.detail(updated.id), updated);
    void queryClient.invalidateQueries({ queryKey: inspectionKeys.history(updated.id) });
    // Whether photos may still be added or removed follows the status.
    void queryClient.invalidateQueries({ queryKey: inspectionKeys.photos(updated.id) });
    void queryClient.invalidateQueries({ queryKey: [...inspectionKeys.all, 'list'] });
  };
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-sm font-semibold text-fg-muted">{label}</dt>
      <dd className="break-words text-fg">{children}</dd>
    </div>
  );
}

// ------------------------------------------------------------------ summary

function Summary({ inspection }: { inspection: InspectionView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const date = (iso: string) => formatDateTime(iso, { locale, timeZone: inspection.site.timeZone });
  const steps = [
    ['startedAt', inspection.startedAt],
    ['completedAt', inspection.completedAt],
    ['closedAt', inspection.closedAt],
    ['cancelledAt', inspection.cancelledAt],
  ] as const;
  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <InspectionStatusBadge status={inspection.status} />
        <InspectionOverdueBadge overdue={inspection.overdue} />
      </div>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Item label={t('inspections.fields.site')}>
          {t('incidents.siteOption', {
            company: inspection.site.companyName,
            site: inspection.site.name,
          })}
        </Item>
        <Item label={t('inspections.fields.template')}>
          {`${inspection.template.number} — ${textIn(inspection.template.title, locale, '—')}`}
          {inspection.checklist
            ? ` · ${t('inspections.fields.versionValue', {
                number: inspection.checklist.versionNumber,
              })}`
            : ''}
        </Item>
        <Item label={t('inspections.fields.inspector')}>{inspection.inspector.email}</Item>
        <Item label={t('inspections.fields.plannedDate')}>
          {formatCalendarDate(inspection.plannedDate, locale)}
        </Item>
        <Item label={t('inspections.fields.createdBy')}>
          {t('inspections.fields.byOn', {
            email: inspection.createdBy,
            date: date(inspection.createdAt),
          })}
        </Item>
        {steps.map(([key, value]) =>
          value ? (
            <Item key={key} label={t(`inspections.fields.${key}`)}>
              {date(value)}
            </Item>
          ) : null,
        )}
      </dl>
    </Card>
  );
}

// ------------------------------------------------------------------ planning

function PlanningCard({
  inspection,
  onDirtyChange,
}: {
  inspection: InspectionView;
  onDirtyChange: (key: string, dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  const updated = useInspectionUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const initial = { inspectorId: inspection.inspector.id, plannedDate: inspection.plannedDate };
  const [values, setValues] = useState(initial);
  const options = useQuery({
    queryKey: inspectionKeys.options(inspection.site.id),
    queryFn: ({ signal }) => getPlanningOptions(inspection.site.id, signal),
  });
  const dirty =
    values.inspectorId !== initial.inspectorId || values.plannedDate !== initial.plannedDate;
  useEffect(() => {
    onDirtyChange('planning', dirty);
    return () => onDirtyChange('planning', false);
  }, [dirty, onDirtyChange]);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        version: inspection.version,
        ...(values.inspectorId === initial.inspectorId ? {} : { inspectorId: values.inspectorId }),
        ...(values.plannedDate === initial.plannedDate ? {} : { plannedDate: values.plannedDate }),
      };
      return updateInspection(inspection.id, body, keys.keyFor(['planning', body]));
    },
    // The card is drawn again from the new version: its input is then saved.
    onSuccess: updated,
  });
  // The inspector in place stays offered even if no longer listed.
  const people = options.data?.inspectors ?? [];
  const offered = people.some((person) => person.id === inspection.inspector.id)
    ? people
    : [inspection.inspector, ...people];
  return (
    <Card title={t('inspections.planning.title')}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (dirty && values.plannedDate !== '') save.mutate();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label={t('inspections.fields.inspector')}
            value={values.inspectorId}
            disabled={save.isPending || !options.isSuccess}
            onChange={(event) =>
              setValues((before) => ({ ...before, inspectorId: event.target.value }))
            }
          >
            {offered.map((person) => (
              <option key={person.id} value={person.id}>
                {person.email}
              </option>
            ))}
          </SelectField>
          <TextField
            type="date"
            label={t('inspections.fields.plannedDate')}
            hint={t('inspections.fields.plannedDateHint', { zone: inspection.site.timeZone })}
            value={values.plannedDate}
            disabled={save.isPending}
            onChange={(event) =>
              setValues((before) => ({ ...before, plannedDate: event.target.value }))
            }
          />
        </div>
        <div role="alert">
          {save.error ? (
            <Notice tone="danger">{describeInspectionError(save.error, t)}</Notice>
          ) : null}
        </div>
        <Button type="submit" className="self-start" loading={save.isPending} disabled={!dirty}>
          {t('inspections.planning.save')}
        </Button>
      </form>
    </Card>
  );
}

// ------------------------------------------------------------------ actions

function ActionsCard({
  inspection,
  actions,
  blockers,
}: {
  inspection: InspectionView;
  actions: InspectionAction[];
  blockers: number;
}) {
  const { t } = useTranslation();
  const [transition, setTransition] = useState<InspectionAction | null>(null);
  const waiting = inspection.status === 'IN_PROGRESS' && inspection.canAnswer && blockers > 0;
  if (actions.length === 0 && !waiting) return null;
  return (
    <Card title={t('inspections.actions.title')}>
      {waiting ? (
        <p className="mb-3 text-fg-muted">
          {t('inspections.actions.blocked', { count: blockers })}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        {actions.map((item) => (
          <Button
            key={item}
            variant={item === 'cancel' ? 'secondary' : 'primary'}
            onClick={() => setTransition(item)}
          >
            {t(`inspections.actions.${item}.label`)}
          </Button>
        ))}
      </div>
      {transition ? (
        <TransitionDialog
          inspection={inspection}
          transition={transition}
          onClose={() => setTransition(null)}
        />
      ) : null}
    </Card>
  );
}

function TransitionDialog({
  inspection,
  transition,
  onClose,
}: {
  inspection: InspectionView;
  transition: InspectionAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const updated = useInspectionUpdated();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const needsReason = INSPECTION_ACTIONS_REQUIRING_REASON.includes(transition);
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const apply = useMutation({
    mutationFn: () => {
      const body = {
        action: transition,
        version: inspection.version,
        ...(needsReason ? { reason: reason.trim() } : {}),
      };
      return applyInspectionTransition(
        inspection.id,
        body,
        keys.keyFor(['transition', inspection.id, body]),
      );
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
      onClose();
    },
    // What the server knows may differ from the screen (another device): read it again.
    onError: () =>
      void queryClient.invalidateQueries({ queryKey: inspectionKeys.detail(inspection.id) }),
  });
  return (
    <Dialog
      open
      title={t(`inspections.actions.${transition}.title`, { number: inspection.number })}
      description={t(`inspections.actions.${transition}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('inspections.cancel')}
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
            {t(`inspections.actions.${transition}.confirm`)}
          </Button>
        </>
      }
    >
      {needsReason ? (
        <TextAreaField
          label={t('inspections.actions.reason')}
          value={reason}
          rows={4}
          maxLength={INSPECTION_REASON_MAX_LENGTH}
          disabled={apply.isPending}
          error={showErrors && !reason.trim() ? t('inspections.actions.reasonMissing') : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      ) : null}
      <div role="alert">
        {apply.error ? (
          <Notice tone="danger">{describeInspectionError(apply.error, t)}</Notice>
        ) : null}
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ checklist

function ChecklistCard({
  inspection,
  definition,
  blockers,
  photos,
  onDirtyChange,
}: {
  inspection: InspectionView;
  definition: ChecklistDefinition;
  blockers: ReturnType<typeof inspectionBlockers>;
  photos: InspectionPhotoView[];
  onDirtyChange: (key: string, dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const answers = new Map<string, InspectionAnswerView>(
    inspection.answers.map((saved) => [saved.pointId, saved]),
  );
  const blocked = new Map(
    blockers.map((blocker) => [
      `${String(blocker.section)}.${String(blocker.point)}`,
      blocker.kind,
    ]),
  );
  const planned = inspection.status === 'PLANNED';
  return (
    <Card title={t(planned ? 'inspections.checklist.preview' : 'inspections.checklist.title')}>
      {inspection.status === 'IN_PROGRESS' && !inspection.canAnswer ? (
        <Notice tone="info">{t('inspections.checklist.readOnly')}</Notice>
      ) : null}
      {inspection.canAnswer ? (
        <p className="mb-4 text-fg-muted">{t('inspections.checklist.hint')}</p>
      ) : null}
      <div className="flex flex-col gap-6">
        {definition.sections.map((section, s) => (
          <section
            key={section.id}
            aria-labelledby={`section-${section.id}`}
            className="flex flex-col gap-3"
          >
            <h3 id={`section-${section.id}`} className="text-lg font-semibold text-fg">
              {t('inspections.checklist.section', {
                number: s + 1,
                title: textIn(section.labels, locale, '—'),
              })}
            </h3>
            <ol className="flex flex-col gap-3">
              {section.points.map((point, p) => {
                const position = `${String(s + 1)}.${String(p + 1)}`;
                return (
                  <PointCard
                    key={point.id}
                    inspection={inspection}
                    point={point}
                    position={position}
                    saved={answers.get(point.id) ?? null}
                    missing={blocked.get(position) ?? null}
                    photos={photos.filter((photo) => photo.pointId === point.id)}
                    showAnswer={!planned}
                    onDirtyChange={onDirtyChange}
                  />
                );
              })}
            </ol>
          </section>
        ))}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ findings

function FindingsCard({ inspection }: { inspection: InspectionView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  if (inspection.status !== 'COMPLETED' && inspection.status !== 'CLOSED') return null;
  return (
    <>
      <Card title={t('inspections.findings.title')}>
        {inspection.findingList.length === 0 ? (
          <p className="text-fg-muted">{t('inspections.findings.none')}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {inspection.findingList.map((finding) => (
              <li
                key={finding.id}
                className="flex flex-col gap-1 rounded-control border border-line bg-surface-sunken p-3"
              >
                <p className="font-mono font-semibold text-fg">{finding.reference}</p>
                <p className="text-fg">
                  {t('inspections.findings.point', {
                    position: `${String(finding.section)}.${String(finding.point)}`,
                    label: textIn(finding.labels, locale, '—'),
                  })}
                </p>
                {finding.comment ? (
                  <p className="break-words whitespace-pre-wrap text-fg-muted">{finding.comment}</p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {inspection.findingList.map((finding) => (
        <SourceActions
          key={finding.id}
          source={{ type: 'INSPECTION_FINDING', id: finding.id }}
          settled={inspection.status !== 'COMPLETED'}
          createPath={capaFromFindingPath(inspection.id, finding.id)}
          labels={{
            title: t('inspections.findings.actionsTitle', { reference: finding.reference }),
            none: t('inspections.findings.noActions'),
            create: t('inspections.findings.createAction'),
          }}
        />
      ))}
    </>
  );
}

// ------------------------------------------------------------------ history

const KNOWN_EVENTS = new Set([
  'created',
  'updated',
  'started',
  'completed',
  'closed',
  'cancelled',
  'photo_added',
  'photo_removed',
  'photo_download_link_issued',
]);

function HistoryCard({ inspection }: { inspection: InspectionView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const history = useQuery({
    queryKey: inspectionKeys.history(inspection.id),
    queryFn: ({ signal }) => getInspectionHistory(inspection.id, signal),
  });
  return (
    <Card title={t('inspections.history.title')}>
      <ListStates
        isPending={history.isPending}
        error={history.error}
        isEmpty={history.data?.length === 0}
        emptyTitle={t('inspections.history.empty')}
        onRetry={() => void history.refetch()}
      >
        <ol className="flex flex-col gap-4 border-l-2 border-line pl-4">
          {history.data?.map((entry) => {
            const event = entry.action.replace(/^inspection\./, '');
            const statusChanged = entry.toStatus !== null && entry.fromStatus !== entry.toStatus;
            return (
              <li key={entry.id} className="flex flex-col gap-1">
                <p className="font-medium text-fg">
                  {KNOWN_EVENTS.has(event)
                    ? t(`inspections.history.${event as 'created'}`)
                    : entry.action}
                </p>
                {statusChanged && entry.toStatus ? (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    {entry.fromStatus ? <InspectionStatusBadge status={entry.fromStatus} /> : null}
                    <span aria-hidden="true">→</span>
                    <span className="sr-only">{t('inspections.history.to')}</span>
                    <InspectionStatusBadge status={entry.toStatus} />
                  </div>
                ) : null}
                {entry.reason ? (
                  <p className="break-words whitespace-pre-wrap text-fg">
                    {t('inspections.history.reason', { reason: entry.reason })}
                  </p>
                ) : null}
                <p className="text-sm text-fg-muted">
                  {formatDateTime(entry.occurredAt, { locale, timeZone: inspection.site.timeZone })}
                  {' · '}
                  {entry.actorEmail ?? t('inspections.history.system')}
                </p>
              </li>
            );
          })}
        </ol>
      </ListStates>
    </Card>
  );
}
