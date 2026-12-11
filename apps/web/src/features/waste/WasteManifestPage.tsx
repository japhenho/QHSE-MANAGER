import {
  classificationLabel,
  formatCalendarDate,
  formatDateTime,
  formatFileSize,
  todayIn,
  WASTE_MANIFEST_ACTIONS_REQUIRING_REASON,
  WASTE_MANIFEST_STATUSES,
  WASTE_REASON_MAX_LENGTH,
  type WasteManifestAction,
  type WasteManifestStatus,
  type WasteManifestView,
  wasteQuantitiesDiffer,
  wasteQuantitySchema,
  type WasteRouteRef,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { ROUTES, wasteLotPath } from '../../app/navigation';
import { PdfButton } from '../../components/PdfButton';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import {
  Button,
  buttonClasses,
  Card,
  Checkbox,
  Dialog,
  FileChooser,
  Notice,
  PageHeader,
  ProgressBar,
  SelectField,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { browser } from '../../lib/browser';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import { StandingBadges } from '../contractors/ContractorBadges';
import {
  addWasteReceiptFile,
  getWasteManifest,
  getWasteManifestHistory,
  getWasteManifestOptions,
  listUnassignedWasteLots,
  recordWasteReceipt,
  requestWasteReceiptFileLink,
  setWasteManifestLots,
  transitionWasteManifest,
  wasteKeys,
  wasteManifestKeys,
} from './api';
import { describeWasteError } from './errors';
import { formatWasteQuantity } from './format';
import {
  HazardBadge,
  WasteLotStatusBadge,
  WasteManifestStatusBadge,
  WasteQuantity,
} from './WasteBadges';
import { WasteManifestFormDialog } from './WasteManifestForm';

type DirtyChange = (key: string, dirty: boolean) => void;

/** `/waste-manifests/:id`: a removal, its lots, its receipt, its files and its history. */
export default function WasteManifestPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const manifest = useQuery({
    queryKey: wasteManifestKeys.detail(id),
    queryFn: ({ signal }) => getWasteManifest(id, signal),
  });
  const data = manifest.data;
  const title = data ? t('wasteManifests.page.title', { number: data.number }) : '…';
  usePageTitle(title);
  // One warning for the page (a router has one blocker): any input not saved yet.
  const [dirty, setDirty] = useState<ReadonlySet<string>>(new Set());
  const onDirtyChange = useCallback<DirtyChange>((key, value) => {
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
          <>
            {data ? (
              <PdfButton
                path={`/waste-manifests/${data.id}`}
                historyKey={wasteManifestKeys.history(data.id)}
              />
            ) : null}
            <Link to={ROUTES.wasteManifests} className={buttonClasses({ variant: 'secondary' })}>
              {t('wasteManifests.back')}
            </Link>
          </>
        }
      />
      <ListStates
        isPending={manifest.isPending}
        error={manifest.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void manifest.refetch()}
      >
        {data ? <ManifestBody manifest={data} onDirtyChange={onDirtyChange} /> : null}
      </ListStates>
    </>
  );
}

/** Puts a new view in the cache and reads again what depends on it. */
function useApply() {
  const queryClient = useQueryClient();
  return (result: WasteManifestView) => {
    queryClient.setQueryData(wasteManifestKeys.detail(result.id), result);
    void queryClient.invalidateQueries({ queryKey: wasteManifestKeys.history(result.id) });
    void queryClient.invalidateQueries({ queryKey: [...wasteManifestKeys.all, 'list'] });
    // Lots enter or leave the stock with the manifest.
    void queryClient.invalidateQueries({ queryKey: wasteKeys.all });
  };
}

function useReload(id: string) {
  const queryClient = useQueryClient();
  // What the server knows may differ from the screen (another device): read it again.
  return () => void queryClient.invalidateQueries({ queryKey: wasteManifestKeys.detail(id) });
}

function ManifestBody({
  manifest,
  onDirtyChange,
}: {
  manifest: WasteManifestView;
  onDirtyChange: DirtyChange;
}) {
  const { t } = useTranslation();
  const [transition, setTransition] = useState<WasteManifestAction | null>(null);
  const [editing, setEditing] = useState(false);
  const editable = manifest.canManage && manifest.status === 'DRAFT';
  const frozen =
    manifest.status === 'CLOSED' || manifest.status === 'CANCELLED' ? manifest.status : null;
  return (
    <div className="flex flex-col gap-6">
      {frozen ? <Notice tone="info">{t(`wasteManifests.page.frozen.${frozen}`)}</Notice> : null}
      <Summary manifest={manifest} />
      {manifest.blockers.length > 0 && manifest.canManage ? (
        <Card title={t('wasteManifests.blockers.title')}>
          <ul className="flex flex-col gap-2">
            {manifest.blockers.map((blocker) => (
              <li key={blocker}>
                <Notice tone="warning">{t(`wasteManifests.blockers.${blocker}`)}</Notice>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      {editable || manifest.availableActions.length > 0 ? (
        <Card title={t('waste.actions.title')}>
          <div className="flex flex-wrap gap-3">
            {editable ? (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                {t('wasteManifests.form.open')}
              </Button>
            ) : null}
            {manifest.availableActions.map((action) => (
              <Button
                key={action}
                variant={action === 'cancel' ? 'ghost' : 'primary'}
                onClick={() => setTransition(action)}
              >
                {t(`wasteManifests.actions.${action}.label`)}
              </Button>
            ))}
          </div>
        </Card>
      ) : null}
      <LotsCard manifest={manifest} onDirtyChange={onDirtyChange} />
      {manifest.status === 'REMOVED' && manifest.canManage ? (
        <ReceiptForm key={manifest.version} manifest={manifest} onDirtyChange={onDirtyChange} />
      ) : null}
      {manifest.status !== 'DRAFT' && manifest.status !== 'CANCELLED' ? (
        <ReceiptFilesCard manifest={manifest} />
      ) : null}
      <HistoryCard manifest={manifest} />
      {transition ? (
        <TransitionDialog
          manifest={manifest}
          transition={transition}
          onClose={() => setTransition(null)}
        />
      ) : null}
      {editing ? (
        <WasteManifestFormDialog
          manifest={manifest}
          onClose={() => setEditing(false)}
          onSaved={() => setEditing(false)}
        />
      ) : null}
    </div>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-sm font-semibold text-fg-muted">{label}</dt>
      <dd className="break-words whitespace-pre-wrap text-fg">{children}</dd>
    </div>
  );
}

function routeLabel(route: WasteRouteRef, locale: string): string {
  return route.labels
    ? `${route.code} — ${classificationLabel({ code: route.code, labels: route.labels }, locale)}`
    : route.code;
}

function Summary({ manifest }: { manifest: WasteManifestView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const when = (value: string) =>
    formatDateTime(value, { locale, timeZone: manifest.site.timeZone });
  const unit = manifest.type.unit;
  return (
    <Card>
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Item label={t('waste.fields.status')}>
          <WasteManifestStatusBadge status={manifest.status} />
        </Item>
        <Item label={t('waste.fields.type')}>
          <span className="flex flex-wrap items-center gap-2">
            <span>{`${manifest.type.code} — ${classificationLabel(manifest.type, locale)}`}</span>
            <HazardBadge hazardous={manifest.type.hazardous} />
          </span>
        </Item>
        <Item label={t('waste.fields.site')}>
          {t('incidents.siteOption', {
            company: manifest.site.companyName,
            site: manifest.site.name,
          })}
        </Item>
        <Item label={t('wasteManifests.fields.collector')}>
          <span className="flex flex-wrap items-center gap-2">
            <span>{`${manifest.collector.number} — ${manifest.collector.name}`}</span>
            {manifest.collectorStanding ? (
              <StandingBadges
                cleared={manifest.collectorStanding.cleared}
                flags={manifest.collectorStanding.flags}
              />
            ) : null}
          </span>
        </Item>
        <Item label={t('wasteManifests.fields.carrier')}>{manifest.carrier}</Item>
        <Item label={t('wasteManifests.fields.destination')}>{manifest.destination}</Item>
        <Item label={t('wasteManifests.fields.plannedRoute')}>
          {routeLabel(manifest.plannedRoute, locale)}
        </Item>
        <Item
          label={
            manifest.removedOn
              ? t('wasteManifests.fields.removedQuantity')
              : t('wasteManifests.fields.quantity')
          }
        >
          <span className="flex flex-wrap items-center gap-2">
            <WasteQuantity quantity={manifest.quantity} unit={unit} />
            <span className="text-sm text-fg-muted">
              {t('wasteManifests.lotCount', { count: manifest.lotCount })}
            </span>
          </span>
        </Item>
        {manifest.removedOn ? (
          <Item label={t('wasteManifests.fields.removedOn')}>
            {formatCalendarDate(manifest.removedOn, locale)}
          </Item>
        ) : null}
        {manifest.receivedOn ? (
          <Item label={t('wasteManifests.fields.receivedOn')}>
            {formatCalendarDate(manifest.receivedOn, locale)}
          </Item>
        ) : null}
        {manifest.receivedQuantity ? (
          <Item label={t('wasteManifests.fields.receivedQuantity')}>
            <WasteQuantity quantity={manifest.receivedQuantity} unit={unit} />
          </Item>
        ) : null}
        {manifest.actualRoute ? (
          <Item label={t('wasteManifests.fields.actualRoute')}>
            {routeLabel(manifest.actualRoute, locale)}
          </Item>
        ) : null}
        {manifest.discrepancyReason ? (
          <Item label={t('wasteManifests.fields.discrepancyReason')}>
            {manifest.discrepancyReason}
          </Item>
        ) : null}
        {manifest.notes ? <Item label={t('waste.fields.notes')}>{manifest.notes}</Item> : null}
        {manifest.status === 'CANCELLED' && manifest.statusReason ? (
          <Item label={t('wasteManifests.fields.cancelReason')}>{manifest.statusReason}</Item>
        ) : null}
        {manifest.statusChangedAt ? (
          <Item label={t('wasteManifests.fields.statusChangedAt')}>
            {when(manifest.statusChangedAt)}
          </Item>
        ) : null}
        <Item label={t('wasteManifests.fields.createdBy')}>
          {t('waste.byOn', { who: manifest.createdBy.email, when: when(manifest.createdAt) })}
        </Item>
      </dl>
    </Card>
  );
}

/** Lots of the manifest; in a draft, chosen among the lots in stock no manifest holds. */
function LotsCard({
  manifest,
  onDirtyChange,
}: {
  manifest: WasteManifestView;
  onDirtyChange: DirtyChange;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const apply = useApply();
  const reload = useReload(manifest.id);
  const keys = useRef(new IdempotencyKeys()).current;
  const editable = manifest.canManage && manifest.status === 'DRAFT';
  const current = manifest.lots.map((lot) => lot.id);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const free = useQuery({
    queryKey: wasteKeys.unassigned(manifest.site.id, manifest.type.id),
    queryFn: ({ signal }) => listUnassignedWasteLots(manifest.site.id, manifest.type.id, signal),
    enabled: editable && chosen !== null,
  });
  const selection = chosen ?? current;
  const changed =
    chosen !== null &&
    (chosen.length !== current.length || chosen.some((id) => !current.includes(id)));
  useEffect(() => onDirtyChange('lots', changed), [changed, onDirtyChange]);
  useEffect(() => () => onDirtyChange('lots', false), [onDirtyChange]);
  const save = useMutation({
    mutationFn: () => {
      const body = { version: manifest.version, lotIds: selection };
      return setWasteManifestLots(manifest.id, body, keys.keyFor(['lots', manifest.id, body]));
    },
    onSuccess: (result) => {
      keys.reset();
      setChosen(null);
      apply(result);
    },
    onError: reload,
  });
  const offered = [
    ...manifest.lots,
    ...(free.data?.items ?? []).filter((lot) => !current.includes(lot.id)),
  ];
  const toggle = (id: string, on: boolean) =>
    setChosen((before) => {
      const list = before ?? current;
      return on ? [...list, id] : list.filter((entry) => entry !== id);
    });
  const lotLine = (lot: (typeof offered)[number]) =>
    t('wasteManifests.lots.line', {
      number: lot.number,
      day: formatCalendarDate(lot.producedOn, locale),
      place: lot.storageLocation,
    });

  return (
    <Card title={t('wasteManifests.lots.title')}>
      {chosen === null ? (
        <div className="flex flex-col gap-4">
          {manifest.lots.length === 0 ? (
            <p className="text-fg-muted">{t('wasteManifests.lots.empty')}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {manifest.lots.map((lot) => (
                <li key={lot.id} className="flex flex-wrap items-center gap-3">
                  <Link
                    to={wasteLotPath(lot.id)}
                    className="font-mono font-semibold text-primary underline underline-offset-4"
                  >
                    {lot.number}
                  </Link>
                  <WasteQuantity quantity={lot.quantity} unit={lot.type.unit} />
                  <span className="text-sm text-fg-muted">
                    {t('wasteManifests.lots.where', {
                      day: formatCalendarDate(lot.producedOn, locale),
                      place: lot.storageLocation,
                    })}
                  </span>
                  <WasteLotStatusBadge status={lot.status} />
                </li>
              ))}
            </ul>
          )}
          {editable ? (
            <div>
              <Button variant="secondary" onClick={() => setChosen(current)}>
                {t('wasteManifests.lots.edit')}
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-sm text-fg-muted">{t('wasteManifests.lots.hint')}</legend>
          <ListStates
            isPending={free.isPending}
            error={free.error}
            isEmpty={offered.length === 0}
            emptyTitle={t('wasteManifests.lots.noneFree')}
            onRetry={() => void free.refetch()}
          >
            <div className="flex flex-col gap-1">
              {offered.map((lot) => (
                <Checkbox
                  key={lot.id}
                  label={lotLine(lot)}
                  description={t('waste.quantity', {
                    quantity: formatWasteQuantity(lot.quantity, locale),
                    unit: t(`waste.units.${lot.type.unit}`),
                  })}
                  checked={selection.includes(lot.id)}
                  disabled={save.isPending}
                  onChange={(event) => toggle(lot.id, event.target.checked)}
                />
              ))}
            </div>
          </ListStates>
          <div role="alert">
            {save.error ? <Notice tone="danger">{describeWasteError(save.error, t)}</Notice> : null}
          </div>
          <div className="flex flex-wrap gap-3">
            <Button loading={save.isPending} disabled={!changed} onClick={() => save.mutate()}>
              {t('wasteManifests.lots.save')}
            </Button>
            <Button variant="secondary" disabled={save.isPending} onClick={() => setChosen(null)}>
              {t('waste.cancel')}
            </Button>
          </div>
        </fieldset>
      )}
    </Card>
  );
}

/** What the destination received, recorded while the manifest is removed. */
function ReceiptForm({
  manifest,
  onDirtyChange,
}: {
  manifest: WasteManifestView;
  onDirtyChange: DirtyChange;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const apply = useApply();
  const reload = useReload(manifest.id);
  const keys = useRef(new IdempotencyKeys()).current;
  const initial = useRef({
    receivedOn: manifest.receivedOn ?? '',
    receivedQuantity: manifest.receivedQuantity ?? '',
    actualRouteCode: manifest.actualRoute?.code ?? manifest.plannedRoute.code,
    discrepancyReason: manifest.discrepancyReason ?? '',
  }).current;
  const [values, setValues] = useState(initial);
  const [showErrors, setShowErrors] = useState(false);
  const options = useQuery({
    queryKey: wasteManifestKeys.options,
    queryFn: ({ signal }) => getWasteManifestOptions(signal),
  });
  const routes = options.data?.types.find((type) => type.id === manifest.type.id)?.routes ?? [];
  const dirty = (Object.keys(values) as (keyof typeof values)[]).some(
    (key) => values[key].trim() !== initial[key].trim(),
  );
  useEffect(() => onDirtyChange('receipt', dirty), [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange('receipt', false), [onDirtyChange]);
  const quantityValid = wasteQuantitySchema.safeParse(values.receivedQuantity).success;
  const gap = quantityValid && wasteQuantitiesDiffer(manifest.quantity, values.receivedQuantity);
  const today = todayIn(manifest.site.timeZone, new Date());
  const dayError =
    values.receivedOn === ''
      ? undefined
      : values.receivedOn > today
        ? t('wasteManifests.errors.future_date')
        : manifest.removedOn && values.receivedOn < manifest.removedOn
          ? t('waste.errors.before_removal')
          : undefined;
  const save = useMutation({
    mutationFn: () => {
      const body = {
        version: manifest.version,
        receivedOn: values.receivedOn,
        receivedQuantity: values.receivedQuantity.trim(),
        actualRouteCode: values.actualRouteCode,
        discrepancyReason: gap ? values.discrepancyReason.trim() : null,
      };
      return recordWasteReceipt(manifest.id, body, keys.keyFor(['receipt', manifest.id, body]));
    },
    onSuccess: apply,
    onError: reload,
  });
  const set = (field: keyof typeof values, value: string) =>
    setValues((before) => ({ ...before, [field]: value }));
  const missing = (value: string) =>
    showErrors && value.trim() === '' ? t('waste.fields.required') : undefined;
  const busy = save.isPending;
  const unit = t(`waste.units.${manifest.type.unit}`);
  return (
    <Card title={t('wasteManifests.receipt.title')}>
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (
            values.receivedOn === '' ||
            !quantityValid ||
            values.actualRouteCode === '' ||
            dayError !== undefined ||
            (gap && values.discrepancyReason.trim() === '')
          ) {
            setShowErrors(true);
            return;
          }
          save.mutate();
        }}
      >
        <p className="text-sm text-fg-muted">
          {t('wasteManifests.receipt.description', {
            quantity: formatWasteQuantity(manifest.quantity, locale),
            unit,
          })}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={t('wasteManifests.fields.receivedOn')}
            type="date"
            required
            value={values.receivedOn}
            disabled={busy}
            error={missing(values.receivedOn) ?? (showErrors ? dayError : undefined)}
            onChange={(event) => set('receivedOn', event.target.value)}
          />
          <TextField
            label={`${t('wasteManifests.fields.receivedQuantity')} (${unit})`}
            required
            inputMode="decimal"
            hint={t('waste.fields.quantityHint')}
            value={values.receivedQuantity}
            disabled={busy}
            error={
              missing(values.receivedQuantity) ??
              (showErrors && !quantityValid ? t('waste.fields.quantityInvalid') : undefined)
            }
            onChange={(event) => set('receivedQuantity', event.target.value.replace(',', '.'))}
          />
          <SelectField
            label={t('wasteManifests.fields.actualRoute')}
            required
            value={values.actualRouteCode}
            disabled={busy}
            error={missing(values.actualRouteCode)}
            onChange={(event) => set('actualRouteCode', event.target.value)}
          >
            <option value="">{t('wasteManifests.form.choose')}</option>
            {routes.map((route) => (
              <option key={route.code} value={route.code}>
                {`${route.code} — ${classificationLabel(route, locale)}`}
              </option>
            ))}
            {routes.some((route) => route.code === values.actualRouteCode) ||
            values.actualRouteCode === '' ? null : (
              <option value={values.actualRouteCode}>{values.actualRouteCode}</option>
            )}
          </SelectField>
        </div>
        {gap ? (
          <TextAreaField
            label={t('wasteManifests.fields.discrepancyReason')}
            required
            hint={t('wasteManifests.receipt.gapHint')}
            rows={3}
            maxLength={WASTE_REASON_MAX_LENGTH}
            value={values.discrepancyReason}
            disabled={busy}
            error={missing(values.discrepancyReason)}
            onChange={(event) => set('discrepancyReason', event.target.value)}
          />
        ) : null}
        <div role="alert">
          {save.error ? <Notice tone="danger">{describeWasteError(save.error, t)}</Notice> : null}
        </div>
        <div>
          <Button type="submit" loading={busy} disabled={!dirty}>
            {t('wasteManifests.receipt.save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** Receipt files sent back by the destination: added while removed or received, kept. */
function ReceiptFilesCard({ manifest }: { manifest: WasteManifestView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const apply = useApply();
  const [fileId, setFileId] = useState(newClientId);
  const [progress, setProgress] = useState<number | undefined>();
  const [error, setError] = useState<string | undefined>();
  const open = manifest.status === 'REMOVED' || manifest.status === 'RECEIVED';
  const upload = useMutation({
    mutationFn: (file: File) =>
      addWasteReceiptFile(manifest.id, { id: fileId, file, onProgress: setProgress }),
    onSuccess: (result) => {
      setProgress(undefined);
      setFileId(newClientId());
      apply(result);
    },
    onError: (failure) => {
      setProgress(undefined);
      setError(describeWasteError(failure, t));
    },
  });
  const download = useMutation({
    mutationFn: (id: string) => requestWasteReceiptFileLink(manifest.id, id),
    onSuccess: (link) => browser.open(link.url),
    onError: (failure) => setError(describeWasteError(failure, t)),
  });
  return (
    <Card title={t('wasteManifests.files.title')}>
      <div className="flex flex-col gap-4">
        {manifest.receiptFiles.length === 0 ? (
          <p className="text-fg-muted">{t('wasteManifests.files.empty')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {manifest.receiptFiles.map((file) => (
              <li key={file.id} className="flex flex-wrap items-center gap-3">
                <Button
                  variant="secondary"
                  loading={download.isPending && download.variables === file.id}
                  onClick={() => download.mutate(file.id)}
                >
                  {t('wasteManifests.files.download', { name: file.originalName })}
                </Button>
                <span className="text-sm text-fg-muted">
                  {t('wasteManifests.files.meta', {
                    size: formatFileSize(file.sizeBytes, locale),
                    who: file.createdBy.email,
                    when: formatDateTime(file.createdAt, {
                      locale,
                      timeZone: manifest.site.timeZone,
                    }),
                  })}
                </span>
              </li>
            ))}
          </ul>
        )}
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {manifest.canManage && open ? (
          <FileChooser
            label={t('wasteManifests.files.add')}
            accept="application/pdf,image/jpeg,image/png,image/webp"
            disabled={upload.isPending}
            onChoose={(file) => {
              if (!file) return;
              setError(undefined);
              upload.mutate(file);
            }}
          />
        ) : null}
        {progress !== undefined && upload.isPending ? (
          <ProgressBar
            percent={Math.round(progress * 100)}
            label={t('wasteManifests.files.uploading')}
          />
        ) : null}
      </div>
    </Card>
  );
}

function TransitionDialog({
  manifest,
  transition,
  onClose,
}: {
  manifest: WasteManifestView;
  transition: WasteManifestAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const apply = useApply();
  const reload = useReload(manifest.id);
  const keys = useRef(new IdempotencyKeys()).current;
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const needsReason = WASTE_MANIFEST_ACTIONS_REQUIRING_REASON.includes(transition);
  const run = useMutation({
    mutationFn: () => {
      const body = {
        action: transition,
        version: manifest.version,
        ...(needsReason ? { reason: reason.trim() } : {}),
      };
      return transitionWasteManifest(
        manifest.id,
        body,
        keys.keyFor(['transition', manifest.id, body]),
      );
    },
    onSuccess: (result) => {
      keys.reset();
      apply(result);
      onClose();
    },
    onError: reload,
  });
  return (
    <Dialog
      open
      title={t(`wasteManifests.actions.${transition}.title`, { number: manifest.number })}
      description={t(`wasteManifests.actions.${transition}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={run.isPending}>
            {t('waste.cancel')}
          </Button>
          <Button
            loading={run.isPending}
            onClick={() => {
              if (needsReason && !reason.trim()) {
                setShowErrors(true);
                return;
              }
              run.mutate();
            }}
          >
            {t(`wasteManifests.actions.${transition}.confirm`)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {needsReason ? (
          <TextAreaField
            label={t('waste.actions.reason')}
            value={reason}
            rows={4}
            maxLength={WASTE_REASON_MAX_LENGTH}
            disabled={run.isPending}
            error={showErrors && !reason.trim() ? t('waste.actions.reasonMissing') : undefined}
            onChange={(event) => setReason(event.target.value)}
          />
        ) : null}
        <div role="alert">
          {run.error ? <Notice tone="danger">{describeWasteError(run.error, t)}</Notice> : null}
        </div>
      </div>
    </Dialog>
  );
}

const KNOWN_EVENTS = new Set([
  'created',
  'updated',
  'lots_changed',
  'receipt_recorded',
  'removed',
  'received',
  'closed',
  'cancelled',
  'receipt_file_added',
  'receipt_file_link_issued',
  'pdf_generated',
]);
const isStatus = (value: string | null): value is WasteManifestStatus =>
  value !== null && (WASTE_MANIFEST_STATUSES as readonly string[]).includes(value);

function HistoryCard({ manifest }: { manifest: WasteManifestView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const history = useQuery({
    queryKey: wasteManifestKeys.history(manifest.id),
    queryFn: ({ signal }) => getWasteManifestHistory(manifest.id, signal),
  });
  return (
    <Card title={t('waste.history.title')}>
      <ListStates
        isPending={history.isPending}
        error={history.error}
        isEmpty={history.data?.length === 0}
        emptyTitle={t('waste.history.empty')}
        onRetry={() => void history.refetch()}
      >
        <ol className="flex flex-col gap-4 border-l-2 border-line pl-4">
          {history.data?.map((entry) => {
            const event = entry.action.replace(/^waste_manifest\./, '');
            return (
              <li key={entry.id} className="flex flex-col gap-1">
                <p className="font-medium text-fg">
                  {KNOWN_EVENTS.has(event)
                    ? t(`wasteManifests.history.${event as 'created'}`)
                    : entry.action}
                </p>
                {isStatus(entry.fromStatus) &&
                isStatus(entry.toStatus) &&
                entry.fromStatus !== entry.toStatus ? (
                  <p className="text-sm text-fg">
                    {t('waste.history.change', {
                      from: t(`wasteManifests.statuses.${entry.fromStatus}`),
                      to: t(`wasteManifests.statuses.${entry.toStatus}`),
                    })}
                  </p>
                ) : null}
                {entry.reason ? (
                  <p className="break-words whitespace-pre-wrap text-fg">
                    {t('waste.history.reason', { reason: entry.reason })}
                  </p>
                ) : null}
                <p className="text-sm text-fg-muted">
                  {formatDateTime(entry.occurredAt, { locale, timeZone: manifest.site.timeZone })}
                  {' · '}
                  {entry.actorEmail ?? t('waste.history.system')}
                </p>
              </li>
            );
          })}
        </ol>
      </ListStates>
    </Card>
  );
}
