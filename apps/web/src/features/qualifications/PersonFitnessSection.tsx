import {
  calendarDateSchema,
  FITNESS_STATUSES,
  type FitnessRecordView,
  type FitnessStatus,
  formatCalendarDate,
  formatDateTime,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  Card,
  Notice,
  SelectField,
  type StatusTone,
  TextField,
} from '../../components/ui';
import { deviceTimeZone, getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, isApiRequestError, newClientId } from '../../lib/api';
import { ListStates } from '../access/ListStates';
import { getPersonFitness, qualificationKeys, recordFitness } from './api';
import { describeQualificationError } from './errors';

const STATUS_TONES: Record<FitnessStatus, StatusTone> = {
  FIT: 'success',
  FIT_WITH_RESTRICTIONS: 'warning',
  UNFIT: 'danger',
};

interface FitnessValues {
  status: FitnessStatus | '';
  assessedOn: string;
  validUntil: string;
}
const EMPTY: FitnessValues = { status: '', assessedOn: '', validUntil: '' };

/**
 * Fitness of a person (lot P3-02, D-14 option A): the status only, with the day assessed
 * and the last day a fit status holds — never a medical detail. Shown only to a holder
 * of `fitness:read` on the person's site; a holder of `fitness:manage` appends a status.
 */
export function PersonFitnessSection({
  personId,
  onDirtyChange,
}: {
  personId: string;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const locale = getCurrentLocale();
  const keys = useRef(new IdempotencyKeys()).current;
  const [values, setValues] = useState<FitnessValues>(EMPTY);
  const [clientId, setClientId] = useState(newClientId);
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const dirty = values.status !== '' || values.assessedOn !== '' || values.validUntil !== '';
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const data = useQuery({
    queryKey: qualificationKeys.fitness(personId),
    queryFn: ({ signal }) => getPersonFitness(personId, signal),
  });

  const record = useMutation({
    mutationFn: () => {
      const body = {
        id: clientId,
        status: values.status as FitnessStatus,
        assessedOn: values.assessedOn,
        ...(values.status !== 'UNFIT' ? { validUntil: values.validUntil } : {}),
      };
      return recordFitness(personId, body, keys.keyFor(['fitness', body]));
    },
    onSuccess: async (fitness) => {
      queryClient.setQueryData(qualificationKeys.fitness(personId), fitness);
      // The reader's "fit today" of the qualifications follows.
      await queryClient.invalidateQueries({ queryKey: qualificationKeys.person(personId) });
      setValues(EMPTY);
      setClientId(newClientId());
      setError(undefined);
      setNotice(t('fitness.recorded'));
    },
    onError: (failure) => setError(describeQualificationError(failure, t)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setNotice(undefined);
    const dated = calendarDateSchema.safeParse(values.assessedOn).success;
    const until =
      values.status === 'UNFIT' ||
      (calendarDateSchema.safeParse(values.validUntil).success &&
        values.validUntil >= values.assessedOn);
    if (values.status === '' || !dated || !until) {
      setError(t('fitness.invalid'));
      return;
    }
    record.mutate();
  };

  // Outside the caller's scope for this person, the section does not exist.
  if (isApiRequestError(data.error) && data.error.status === 404) return null;

  const statusLabel = (record: FitnessRecordView) =>
    record.validUntil
      ? t('fitness.statusUntil', {
          status: t(`fitness.statuses.${record.status}`),
          date: formatCalendarDate(record.validUntil, locale),
        })
      : t(`fitness.statuses.${record.status}`);

  return (
    <Card
      title={t('fitness.title')}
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
        onRetry={() => void data.refetch()}
      >
        {data.data ? (
          <div className="flex flex-col gap-4">
            <Notice tone="info">{t('fitness.noMedicalData')}</Notice>
            {notice ? <Notice tone="success">{notice}</Notice> : null}
            {data.data.current ? (
              <p className="flex flex-wrap items-center gap-2">
                <span>{t('fitness.current')}</span>
                <Badge tone={STATUS_TONES[data.data.current.status]}>
                  {statusLabel(data.data.current)}
                </Badge>
              </p>
            ) : (
              <p className="text-sm text-fg-muted">{t('fitness.none')}</p>
            )}
            {data.data.history.length > 0 ? (
              <div>
                <h3 className="mb-2 font-semibold">{t('fitness.history')}</h3>
                <ul className="flex flex-col gap-1 text-sm">
                  {data.data.history.map((item) => (
                    <li key={item.id}>
                      {t('fitness.historyItem', {
                        assessedOn: formatCalendarDate(item.assessedOn, locale),
                        status: statusLabel(item),
                        recordedAt: formatDateTime(item.recordedAt, {
                          locale,
                          timeZone: deviceTimeZone(),
                        }),
                        by: item.recordedBy.email,
                      })}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {data.data.canRecord ? (
              <form
                className="grid gap-4 border-t border-line pt-4 md:grid-cols-3"
                noValidate
                onSubmit={submit}
              >
                <h3 className="font-semibold md:col-span-3">{t('fitness.recordTitle')}</h3>
                {error ? (
                  <div className="md:col-span-3">
                    <Notice tone="danger">{error}</Notice>
                  </div>
                ) : null}
                <SelectField
                  label={t('fitness.fields.status')}
                  value={values.status}
                  required
                  onChange={(event) =>
                    setValues((before) => ({
                      ...before,
                      status: event.target.value as FitnessStatus | '',
                    }))
                  }
                >
                  <option value="">{t('fitness.chooseStatus')}</option>
                  {FITNESS_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {t(`fitness.statuses.${status}`)}
                    </option>
                  ))}
                </SelectField>
                <TextField
                  label={t('fitness.fields.assessedOn')}
                  type="date"
                  value={values.assessedOn}
                  max={data.data.today}
                  required
                  onChange={(event) =>
                    setValues((before) => ({ ...before, assessedOn: event.target.value }))
                  }
                />
                {values.status !== 'UNFIT' ? (
                  <TextField
                    label={t('fitness.fields.validUntil')}
                    type="date"
                    value={values.validUntil}
                    required
                    onChange={(event) =>
                      setValues((before) => ({ ...before, validUntil: event.target.value }))
                    }
                  />
                ) : null}
                <div className="md:col-span-3">
                  <Button type="submit" loading={record.isPending} disabled={!dirty}>
                    {t('fitness.record')}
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
