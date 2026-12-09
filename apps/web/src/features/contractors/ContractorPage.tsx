import {
  CONTRACTOR_ACTIONS_REQUIRING_REASON,
  CONTRACTOR_ACTIVITY_MAX_LENGTH,
  CONTRACTOR_DOCUMENT_TITLE_MAX_LENGTH,
  CONTRACTOR_NAME_MAX_LENGTH,
  CONTRACTOR_REASON_MAX_LENGTH,
  type ContractorAction,
  type ContractorDocumentView,
  type ContractorView,
  formatCalendarDate,
  formatDateTime,
  formatFileSize,
  PERMISSIONS,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { personPath, ROUTES } from '../../app/navigation';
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
  TextAreaField,
  TextField,
} from '../../components/ui';
import { deviceTimeZone, getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePermissions } from '../../lib/auth';
import { browser } from '../../lib/browser';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import {
  addContractorDocument,
  addContractorDocumentFile,
  contractorKeys,
  getContractor,
  getContractorHistory,
  listContractorWorkers,
  requestContractorFileLink,
  transitionContractor,
  updateContractor,
  withdrawContractorDocument,
} from './api';
import { ContractorStatusBadge, DocumentStateBadge, StandingBadges } from './ContractorBadges';
import { describeContractorError } from './errors';

/** `/contractors/:id`: a contractor, its documents, its prequalification and its workers. */
export default function ContractorPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const contractor = useQuery({
    queryKey: contractorKeys.detail(id),
    queryFn: ({ signal }) => getContractor(id, signal),
  });
  const data = contractor.data;
  const title = data ? `${data.number} — ${data.name}` : '…';
  usePageTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <Link to={ROUTES.contractors} className={buttonClasses({ variant: 'secondary' })}>
            {t('contractors.back')}
          </Link>
        }
      />
      <ListStates
        isPending={contractor.isPending}
        error={contractor.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void contractor.refetch()}
      >
        {data ? <ContractorBody contractor={data} /> : null}
      </ListStates>
    </>
  );
}

/** Keeps the screen in step with what the server answered after a change. */
function useApply() {
  const queryClient = useQueryClient();
  return (result: ContractorView) => {
    queryClient.setQueryData(contractorKeys.detail(result.id), result);
    void queryClient.invalidateQueries({ queryKey: contractorKeys.history(result.id) });
    void queryClient.invalidateQueries({ queryKey: [...contractorKeys.all, 'list'] });
  };
}

function ContractorBody({ contractor }: { contractor: ContractorView }) {
  const { t } = useTranslation();
  const can = usePermissions();
  const [transition, setTransition] = useState<ContractorAction | null>(null);
  return (
    <div className="flex flex-col gap-6">
      <Summary contractor={contractor} />
      {contractor.availableActions.length > 0 ? (
        <Card title={t('contractors.actions.title')}>
          <div className="flex flex-wrap gap-3">
            {contractor.availableActions.map((action) => (
              <Button
                key={action}
                variant={action === 'qualify' || action === 'reinstate' ? 'primary' : 'secondary'}
                onClick={() => setTransition(action)}
              >
                {t(`contractors.actions.${action}.label`)}
              </Button>
            ))}
          </div>
        </Card>
      ) : null}
      {contractor.canManage ? <EditCard key={contractor.version} contractor={contractor} /> : null}
      <DocumentsCard contractor={contractor} />
      {can(PERMISSIONS.PEOPLE_READ, { anywhere: true }) ? (
        <WorkersCard contractorId={contractor.id} />
      ) : null}
      <HistoryCard contractor={contractor} />
      {transition ? (
        <TransitionDialog
          contractor={contractor}
          transition={transition}
          onClose={() => setTransition(null)}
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

function Summary({ contractor }: { contractor: ContractorView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  return (
    <Card>
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Item label={t('contractors.fields.activity')}>{contractor.activity || '—'}</Item>
        <Item label={t('contractors.fields.status')}>
          <ContractorStatusBadge status={contractor.status} />
        </Item>
        <Item label={t('contractors.fields.standing')}>
          <StandingBadges cleared={contractor.cleared} flags={contractor.flags} />
        </Item>
        <Item label={t('contractors.fields.today')}>
          {formatCalendarDate(contractor.today, locale)}
        </Item>
        {contractor.qualifiedOn ? (
          <Item label={t('contractors.fields.qualifiedOn')}>
            {formatCalendarDate(contractor.qualifiedOn, locale)}
          </Item>
        ) : null}
        {contractor.statusReason ? (
          <Item label={t('contractors.fields.statusReason')}>{contractor.statusReason}</Item>
        ) : null}
      </dl>
    </Card>
  );
}

function EditCard({ contractor }: { contractor: ContractorView }) {
  const { t } = useTranslation();
  const apply = useApply();
  const keys = useRef(new IdempotencyKeys()).current;
  const [name, setName] = useState(contractor.name);
  const [activity, setActivity] = useState(contractor.activity);
  const dirty = name !== contractor.name || activity !== contractor.activity;
  useUnsavedChangesWarning(dirty);
  const save = useMutation({
    mutationFn: () => {
      const body = { version: contractor.version, name: name.trim(), activity: activity.trim() };
      return updateContractor(contractor.id, body, keys.keyFor(['update', body]));
    },
    onSuccess: apply,
  });
  return (
    <Card title={t('contractors.edit.title')}>
      <form
        className="flex max-w-2xl flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim() && dirty) save.mutate();
        }}
      >
        <TextField
          label={t('contractors.fields.name')}
          value={name}
          maxLength={CONTRACTOR_NAME_MAX_LENGTH}
          disabled={save.isPending}
          error={!name.trim() ? t('contractors.fields.required') : undefined}
          onChange={(event) => setName(event.target.value)}
        />
        <TextAreaField
          label={t('contractors.fields.activity')}
          value={activity}
          rows={3}
          maxLength={CONTRACTOR_ACTIVITY_MAX_LENGTH}
          disabled={save.isPending}
          onChange={(event) => setActivity(event.target.value)}
        />
        {save.error ? (
          <Notice tone="danger">{describeContractorError(save.error, t)}</Notice>
        ) : null}
        <div>
          <Button type="submit" loading={save.isPending} disabled={!dirty || !name.trim()}>
            {t('contractors.edit.save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function TransitionDialog({
  contractor,
  transition,
  onClose,
}: {
  contractor: ContractorView;
  transition: ContractorAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const apply = useApply();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const needsReason = CONTRACTOR_ACTIONS_REQUIRING_REASON.includes(transition);
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const move = useMutation({
    mutationFn: () => {
      const body = {
        action: transition,
        version: contractor.version,
        ...(needsReason ? { reason: reason.trim() } : {}),
      };
      return transitionContractor(contractor.id, body, keys.keyFor(['transition', body]));
    },
    onSuccess: (result) => {
      apply(result);
      onClose();
    },
    onError: () =>
      void queryClient.invalidateQueries({ queryKey: contractorKeys.detail(contractor.id) }),
  });
  return (
    <Dialog
      open
      title={t(`contractors.actions.${transition}.title`, { name: contractor.name })}
      description={t(`contractors.actions.${transition}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={move.isPending}>
            {t('contractors.cancel')}
          </Button>
          <Button
            loading={move.isPending}
            onClick={() => {
              if (needsReason && !reason.trim()) {
                setShowErrors(true);
                return;
              }
              move.mutate();
            }}
          >
            {t(`contractors.actions.${transition}.confirm`)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {needsReason ? (
          <TextAreaField
            label={t('contractors.actions.reason')}
            value={reason}
            rows={4}
            maxLength={CONTRACTOR_REASON_MAX_LENGTH}
            disabled={move.isPending}
            error={
              showErrors && !reason.trim() ? t('contractors.actions.reasonMissing') : undefined
            }
            onChange={(event) => setReason(event.target.value)}
          />
        ) : null}
        <div role="alert">
          {move.error ? (
            <Notice tone="danger">{describeContractorError(move.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ documents

function DocumentsCard({ contractor }: { contractor: ContractorView }) {
  const { t } = useTranslation();
  const active = contractor.documents.filter((document) => !document.withdrawnAt);
  const withdrawn = contractor.documents.filter((document) => document.withdrawnAt);
  return (
    <Card title={t('contractors.documents.title')}>
      <div className="flex flex-col gap-4">
        <p className="text-fg-muted">{t('contractors.documents.description')}</p>
        {active.length === 0 ? (
          <p className="text-fg-muted">{t('contractors.documents.empty')}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {active.map((document) => (
              <DocumentItem key={document.id} contractor={contractor} document={document} />
            ))}
          </ul>
        )}
        {contractor.canManage ? <AddDocumentForm contractor={contractor} /> : null}
        {withdrawn.length > 0 ? (
          <details>
            <summary className="cursor-pointer font-medium">
              {t('contractors.documents.withdrawn', { count: withdrawn.length })}
            </summary>
            <ul className="mt-3 flex flex-col gap-2">
              {withdrawn.map((document) => (
                <li key={document.id} className="text-fg-muted">
                  {t('contractors.documents.withdrawnItem', {
                    title: document.title,
                    reason: document.withdrawalReason ?? '',
                  })}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
    </Card>
  );
}

function DocumentItem({
  contractor,
  document,
}: {
  contractor: ContractorView;
  document: ContractorDocumentView;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const apply = useApply();
  const keys = useRef(new IdempotencyKeys()).current;
  const [fileId, setFileId] = useState(newClientId);
  const [validUntil, setValidUntil] = useState('');
  const [progress, setProgress] = useState<number | undefined>();
  const [withdrawing, setWithdrawing] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>();
  const current = document.current;

  const upload = useMutation({
    mutationFn: (file: File) =>
      addContractorDocumentFile(contractor.id, document.id, {
        id: fileId,
        file,
        ...(validUntil ? { validUntil } : {}),
        onProgress: setProgress,
      }),
    onSuccess: (result) => {
      setProgress(undefined);
      setValidUntil('');
      setFileId(newClientId());
      apply(result);
    },
    onError: (failure) => {
      setProgress(undefined);
      setError(describeContractorError(failure, t));
    },
  });
  const download = useMutation({
    mutationFn: (id: string) => requestContractorFileLink(contractor.id, document.id, id),
    onSuccess: (link) => browser.open(link.url),
    onError: (failure) => setError(describeContractorError(failure, t)),
  });
  const withdraw = useMutation({
    mutationFn: () => {
      const body = { version: document.version, reason: reason.trim() };
      return withdrawContractorDocument(
        contractor.id,
        document.id,
        body,
        keys.keyFor(['withdraw', document.id, body]),
      );
    },
    onSuccess: apply,
    onError: (failure) => setError(describeContractorError(failure, t)),
  });

  return (
    <li className="flex flex-col gap-2 rounded-md border border-line p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 font-medium break-words">{document.title}</span>
        <span className="flex flex-wrap gap-2">
          <DocumentStateBadge state={document.state} />
          <span className="text-sm text-fg-muted">
            {document.required
              ? t('contractors.documents.required')
              : t('contractors.documents.optional')}
          </span>
        </span>
      </div>
      {current ? (
        <p className="text-sm text-fg-muted">
          {t('contractors.documents.current', {
            name: current.fileName,
            size: formatFileSize(current.sizeBytes, locale),
            received: formatDateTime(current.receivedAt, { locale, timeZone: deviceTimeZone() }),
          })}
          {' · '}
          {current.validUntil
            ? t('contractors.documents.validUntil', {
                day: formatCalendarDate(current.validUntil, locale),
              })
            : t('contractors.documents.noEnd')}
        </p>
      ) : (
        <p className="text-sm text-fg-muted">{t('contractors.documents.noFile')}</p>
      )}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <div className="flex flex-wrap items-end gap-2">
        {current ? (
          <Button
            variant="secondary"
            loading={download.isPending}
            onClick={() => download.mutate(current.id)}
          >
            {t('contractors.documents.download', { name: current.fileName })}
          </Button>
        ) : null}
        {contractor.canManage ? (
          <>
            <TextField
              size="md"
              type="date"
              label={t('contractors.documents.validUntilField')}
              hint={t('contractors.documents.validUntilHint')}
              value={validUntil}
              disabled={upload.isPending}
              onChange={(event) => setValidUntil(event.target.value)}
            />
            <FileChooser
              label={current ? t('contractors.documents.replace') : t('contractors.documents.add')}
              accept="application/pdf,image/jpeg,image/png,image/webp"
              disabled={upload.isPending}
              onChoose={(file) => {
                if (!file) return;
                setError(undefined);
                upload.mutate(file);
              }}
            />
            {!withdrawing ? (
              <Button variant="ghost" onClick={() => setWithdrawing(true)}>
                {t('contractors.documents.withdraw')}
              </Button>
            ) : null}
          </>
        ) : null}
      </div>
      {progress !== undefined && upload.isPending ? (
        <ProgressBar
          percent={Math.round(progress * 100)}
          label={t('contractors.documents.uploading')}
        />
      ) : null}
      {document.earlier.length > 0 ? (
        <details>
          <summary className="cursor-pointer text-sm">
            {t('contractors.documents.earlier', { count: document.earlier.length })}
          </summary>
          <ul className="mt-2 flex flex-col gap-1">
            {document.earlier.map((file) => (
              <li key={file.id} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="min-w-0 break-words">
                  {file.fileName}
                  {' · '}
                  {file.validUntil
                    ? t('contractors.documents.validUntil', {
                        day: formatCalendarDate(file.validUntil, locale),
                      })
                    : t('contractors.documents.noEnd')}
                </span>
                <Button variant="ghost" onClick={() => download.mutate(file.id)}>
                  {t('contractors.documents.downloadShort')}
                </Button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {withdrawing ? (
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!reason.trim()) {
              setError(t('contractors.errors.reason_required'));
              return;
            }
            withdraw.mutate();
          }}
        >
          <TextAreaField
            label={t('contractors.documents.withdrawReason')}
            value={reason}
            rows={3}
            maxLength={CONTRACTOR_REASON_MAX_LENGTH}
            disabled={withdraw.isPending}
            onChange={(event) => setReason(event.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={withdraw.isPending}>
              {t('contractors.documents.withdrawConfirm')}
            </Button>
            <Button variant="secondary" onClick={() => setWithdrawing(false)}>
              {t('contractors.cancel')}
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}

function AddDocumentForm({ contractor }: { contractor: ContractorView }) {
  const { t } = useTranslation();
  const apply = useApply();
  const keys = useRef(new IdempotencyKeys()).current;
  const [clientId, setClientId] = useState(newClientId);
  const [title, setTitle] = useState('');
  const [required, setRequired] = useState(true);
  const [showErrors, setShowErrors] = useState(false);
  const add = useMutation({
    mutationFn: () => {
      const body = { id: clientId, title: title.trim(), required };
      return addContractorDocument(contractor.id, body, keys.keyFor(['document', body]));
    },
    onSuccess: (result) => {
      keys.reset();
      setClientId(newClientId());
      setTitle('');
      setRequired(true);
      setShowErrors(false);
      apply(result);
    },
  });
  return (
    <form
      className="flex max-w-2xl flex-col gap-3 border-t border-line pt-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!title.trim()) {
          setShowErrors(true);
          return;
        }
        add.mutate();
      }}
    >
      <TextField
        label={t('contractors.documents.newTitle')}
        value={title}
        maxLength={CONTRACTOR_DOCUMENT_TITLE_MAX_LENGTH}
        disabled={add.isPending}
        error={showErrors && !title.trim() ? t('contractors.fields.required') : undefined}
        onChange={(event) => setTitle(event.target.value)}
      />
      <Checkbox
        label={t('contractors.documents.requiredField')}
        description={t('contractors.documents.requiredHint')}
        checked={required}
        disabled={add.isPending}
        onChange={(event) => setRequired(event.target.checked)}
      />
      {add.error ? <Notice tone="danger">{describeContractorError(add.error, t)}</Notice> : null}
      <div>
        <Button type="submit" loading={add.isPending}>
          {t('contractors.documents.addConfirm')}
        </Button>
      </div>
    </form>
  );
}

// --------------------------------------------------------------- workers, history

function WorkersCard({ contractorId }: { contractorId: string }) {
  const { t } = useTranslation();
  const workers = useQuery({
    queryKey: contractorKeys.workers(contractorId),
    queryFn: ({ signal }) => listContractorWorkers(contractorId, signal),
  });
  return (
    <Card title={t('contractors.workers.title')}>
      <ListStates
        isPending={workers.isPending}
        error={workers.error}
        isEmpty={workers.data?.items.length === 0}
        emptyTitle={t('contractors.workers.empty')}
        onRetry={() => void workers.refetch()}
      >
        <ul className="flex flex-col gap-2">
          {workers.data?.items.map((person) => (
            <li key={person.id}>
              <Link
                to={personPath(person.id)}
                className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
              >
                {t('contractors.workers.name', {
                  last: person.lastName,
                  first: person.firstName,
                  number: person.number,
                })}
              </Link>
              <span className="text-fg-muted">{` · ${person.site.name}`}</span>
            </li>
          ))}
        </ul>
      </ListStates>
    </Card>
  );
}

const KNOWN_EVENTS = new Set([
  'created',
  'updated',
  'qualified',
  'rejected',
  'suspended',
  'reinstated',
  'reopened',
  'document_added',
  'document_updated',
  'document_withdrawn',
  'document_file_added',
  'document_download_link_issued',
]);

function HistoryCard({ contractor }: { contractor: ContractorView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const history = useQuery({
    queryKey: contractorKeys.history(contractor.id),
    queryFn: ({ signal }) => getContractorHistory(contractor.id, signal),
  });
  return (
    <Card title={t('contractors.history.title')}>
      <ListStates
        isPending={history.isPending}
        error={history.error}
        isEmpty={history.data?.length === 0}
        emptyTitle={t('contractors.history.empty')}
        onRetry={() => void history.refetch()}
      >
        <ol className="flex flex-col gap-4 border-l-2 border-line pl-4">
          {history.data?.map((entry) => {
            const event = entry.action.replace(/^contractor\./, '');
            return (
              <li key={entry.id} className="flex flex-col gap-1">
                <p className="font-medium text-fg">
                  {KNOWN_EVENTS.has(event)
                    ? t(`contractors.history.events.${event as 'created'}`)
                    : entry.action}
                  {entry.documentTitle ? ` — ${entry.documentTitle}` : ''}
                </p>
                {entry.reason ? (
                  <p className="break-words whitespace-pre-wrap text-fg">
                    {t('contractors.history.reason', { reason: entry.reason })}
                  </p>
                ) : null}
                <p className="text-sm text-fg-muted">
                  {formatDateTime(entry.occurredAt, { locale, timeZone: deviceTimeZone() })}
                  {' · '}
                  {entry.actorEmail ?? t('contractors.history.system')}
                </p>
              </li>
            );
          })}
        </ol>
      </ListStates>
    </Card>
  );
}
