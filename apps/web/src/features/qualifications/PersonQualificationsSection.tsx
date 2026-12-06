import {
  calendarDateSchema,
  classificationLabel,
  formatCalendarDate,
  PERMISSIONS,
  type QualificationState,
  type QualificationView,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { trainingSessionPath } from '../../app/navigation';
import {
  Badge,
  Button,
  Card,
  FileChooser,
  Notice,
  ProgressBar,
  SelectField,
  type StatusTone,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { browser } from '../../lib/browser';
import { IdempotencyKeys, isApiRequestError, newClientId } from '../../lib/api';
import { usePermissions } from '../../lib/auth';
import { ListStates } from '../access/ListStates';
import {
  addQualificationProof,
  getPersonQualifications,
  grantQualification,
  listQualificationTypes,
  qualificationKeys,
  requestProofLink,
  transitionQualification,
} from './api';
import { describeQualificationError } from './errors';

const STATE_TONES: Record<QualificationState, StatusTone> = {
  VALID: 'success',
  NOT_YET_VALID: 'info',
  EXPIRED: 'warning',
  WITHDRAWN: 'neutral',
};

interface GrantValues {
  typeId: string;
  obtainedOn: string;
  expiresOn: string;
}
const EMPTY: GrantValues = { typeId: '', obtainedOn: '', expiresOn: '' };

/**
 * Qualifications of a person, on their page: what they hold on the site's today, and
 * only whether they are fit — never their fitness status (lot P3-02). A grantor of the
 * site grants, withdraws with a reason and adds proofs.
 */
export function PersonQualificationsSection({
  personId,
  onDirtyChange,
}: {
  personId: string;
  /** The page holds the single unsaved-input warning a route allows. */
  onDirtyChange: (dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const locale = getCurrentLocale();
  const keys = useRef(new IdempotencyKeys()).current;
  const [values, setValues] = useState<GrantValues>(EMPTY);
  const [clientId, setClientId] = useState(newClientId);
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const dirty = values.typeId !== '' || values.obtainedOn !== '' || values.expiresOn !== '';
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const data = useQuery({
    queryKey: qualificationKeys.person(personId),
    queryFn: ({ signal }) => getPersonQualifications(personId, signal),
  });
  const canGrant = data.data?.canGrant === true;
  const types = useQuery({
    queryKey: qualificationKeys.types('active'),
    queryFn: ({ signal }) => listQualificationTypes('active', signal),
    enabled: canGrant,
  });
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: qualificationKeys.person(personId) });

  const grant = useMutation({
    mutationFn: () => {
      const body = {
        id: clientId,
        typeId: values.typeId,
        obtainedOn: values.obtainedOn,
        ...(values.expiresOn ? { expiresOn: values.expiresOn } : {}),
      };
      return grantQualification(personId, body, keys.keyFor(['grant', body]));
    },
    onSuccess: async (granted) => {
      setValues(EMPTY);
      setClientId(newClientId());
      setError(undefined);
      setNotice(t('qualifications.granted', { type: classificationLabel(granted.type, locale) }));
      await refresh();
    },
    onError: (failure) => setError(describeQualificationError(failure, t)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setNotice(undefined);
    const valid =
      values.typeId !== '' &&
      calendarDateSchema.safeParse(values.obtainedOn).success &&
      (values.expiresOn === '' ||
        (calendarDateSchema.safeParse(values.expiresOn).success &&
          values.expiresOn >= values.obtainedOn));
    if (!valid) {
      setError(t('qualifications.grantInvalid'));
      return;
    }
    grant.mutate();
  };

  // Outside the caller's scope for this person, the section does not exist.
  if (isApiRequestError(data.error) && data.error.status === 404) return null;

  const set = (field: keyof GrantValues, value: string) =>
    setValues((before) => ({ ...before, [field]: value }));

  return (
    <Card
      title={t('qualifications.title')}
      aside={
        data.data ? (
          <Badge tone={data.data.fitToday ? 'success' : 'warning'}>
            {data.data.fitToday ? t('qualifications.fitToday') : t('qualifications.notFitToday')}
          </Badge>
        ) : undefined
      }
    >
      <ListStates
        isPending={data.isPending}
        error={data.error}
        isEmpty={false}
        emptyTitle=""
        emptyDescription=""
        onRetry={() => void data.refetch()}
      >
        {data.data ? (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-fg-muted">
              {t('qualifications.todayOnSite', {
                date: formatCalendarDate(data.data.today, locale),
                site: data.data.person.site.name,
              })}
            </p>
            {notice ? <Notice tone="success">{notice}</Notice> : null}
            {data.data.items.length === 0 ? (
              <p className="text-sm text-fg-muted">{t('qualifications.none')}</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {data.data.items.map((item) => (
                  <QualificationItem
                    key={`${item.id}:${String(item.version)}:${item.proof?.id ?? ''}`}
                    personId={personId}
                    item={item}
                    onChanged={refresh}
                  />
                ))}
              </ul>
            )}
            {canGrant ? (
              <form
                className="grid gap-4 border-t border-line pt-4 md:grid-cols-3"
                noValidate
                onSubmit={submit}
              >
                <h3 className="font-semibold md:col-span-3">{t('qualifications.grantTitle')}</h3>
                {error ? (
                  <div className="md:col-span-3">
                    <Notice tone="danger">{error}</Notice>
                  </div>
                ) : null}
                <SelectField
                  label={t('qualifications.fields.type')}
                  value={values.typeId}
                  required
                  onChange={(event) => set('typeId', event.target.value)}
                >
                  <option value="">{t('qualifications.chooseType')}</option>
                  {(types.data?.items ?? []).map((type) => (
                    <option key={type.id} value={type.id}>
                      {classificationLabel(type, locale)}
                    </option>
                  ))}
                </SelectField>
                <TextField
                  label={t('qualifications.fields.obtainedOn')}
                  type="date"
                  value={values.obtainedOn}
                  max={data.data.today}
                  required
                  onChange={(event) => set('obtainedOn', event.target.value)}
                />
                <TextField
                  label={t('qualifications.fields.expiresOn')}
                  hint={t('qualifications.fields.expiresOnHint')}
                  type="date"
                  value={values.expiresOn}
                  onChange={(event) => set('expiresOn', event.target.value)}
                />
                <div className="md:col-span-3">
                  <Button type="submit" loading={grant.isPending} disabled={!dirty}>
                    {t('qualifications.grant')}
                  </Button>
                </div>
              </form>
            ) : null}
          </div>
        ) : null}
      </ListStates>
    </Card>
  );
}

function QualificationItem({
  personId,
  item,
  onChanged,
}: {
  personId: string;
  item: QualificationView;
  onChanged: () => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const can = usePermissions();
  const locale = getCurrentLocale();
  const keys = useRef(new IdempotencyKeys()).current;
  const [withdrawing, setWithdrawing] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [progress, setProgress] = useState<number | undefined>();
  const [proofId] = useState(newClientId);
  const label = classificationLabel(item.type, locale);

  const withdraw = useMutation({
    mutationFn: () => {
      const body = { action: 'withdraw' as const, version: item.version, reason: reason.trim() };
      return transitionQualification(
        personId,
        item.id,
        body,
        keys.keyFor(['withdraw', item.id, body]),
      );
    },
    onSuccess: onChanged,
    onError: (failure) => setError(describeQualificationError(failure, t)),
  });
  const upload = useMutation({
    mutationFn: (file: File) =>
      addQualificationProof(personId, item.id, { id: proofId, file, onProgress: setProgress }),
    onSuccess: onChanged,
    onError: (failure) => {
      setProgress(undefined);
      setError(describeQualificationError(failure, t));
    },
  });
  const download = useMutation({
    mutationFn: (id: string) => requestProofLink(personId, item.id, id),
    onSuccess: (link) => browser.open(link.url),
    onError: (failure) => setError(describeQualificationError(failure, t)),
  });

  return (
    <li className="flex flex-col gap-2 rounded-md border border-line p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{label}</span>
        <Badge tone={STATE_TONES[item.state]}>{t(`qualifications.states.${item.state}`)}</Badge>
      </div>
      <p className="text-sm text-fg-muted">
        {item.expiresOn
          ? t('qualifications.period', {
              from: formatCalendarDate(item.obtainedOn, locale),
              to: formatCalendarDate(item.expiresOn, locale),
            })
          : t('qualifications.periodOpen', { from: formatCalendarDate(item.obtainedOn, locale) })}
      </p>
      {item.trainingSessionId ? (
        <p className="text-sm text-fg-muted">
          {t('qualifications.fromTraining')}
          {can(PERMISSIONS.TRAINING_READ, { anywhere: true }) ? (
            <>
              {' · '}
              <Link
                to={trainingSessionPath(item.trainingSessionId)}
                className="font-semibold text-primary underline underline-offset-4"
              >
                {t('qualifications.openTraining')}
              </Link>
            </>
          ) : null}
        </p>
      ) : null}
      {item.withdrawalReason ? (
        <p className="text-sm">
          {t('qualifications.withdrawnBecause', { reason: item.withdrawalReason })}
        </p>
      ) : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <div className="flex flex-wrap items-center gap-2">
        {item.proof ? (
          <Button
            variant="secondary"
            loading={download.isPending}
            onClick={() => item.proof && download.mutate(item.proof.id)}
          >
            {t('qualifications.downloadProof', { name: item.proof.file.originalName })}
          </Button>
        ) : (
          <span className="text-sm text-fg-muted">{t('qualifications.noProof')}</span>
        )}
        {item.canAttachProof ? (
          <FileChooser
            label={item.proof ? t('qualifications.replaceProof') : t('qualifications.addProof')}
            accept="application/pdf,image/jpeg,image/png,image/webp"
            disabled={upload.isPending}
            onChoose={(file) => {
              if (!file) return;
              setError(undefined);
              upload.mutate(file);
            }}
          />
        ) : null}
        {item.availableActions.includes('withdraw') && !withdrawing ? (
          <Button variant="ghost" onClick={() => setWithdrawing(true)}>
            {t('qualifications.withdraw')}
          </Button>
        ) : null}
      </div>
      {progress !== undefined && upload.isPending ? (
        <ProgressBar percent={Math.round(progress * 100)} label={t('qualifications.uploading')} />
      ) : null}
      {withdrawing ? (
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!reason.trim()) {
              setError(t('qualifications.errors.reason_required'));
              return;
            }
            withdraw.mutate();
          }}
        >
          <TextAreaField
            label={t('qualifications.fields.reason', { type: label })}
            value={reason}
            required
            onChange={(event) => setReason(event.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={withdraw.isPending}>
              {t('qualifications.confirmWithdraw')}
            </Button>
            <Button variant="ghost" onClick={() => setWithdrawing(false)}>
              {t('qualifications.cancel')}
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}
