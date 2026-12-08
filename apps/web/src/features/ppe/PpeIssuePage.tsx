import {
  classificationLabel,
  formatCalendarDate,
  formatDateTime,
  PPE_ISSUE_ACTIONS_REQUIRING_REASON,
  PPE_REASON_MAX_LENGTH,
  type PpeIssueAction,
  type PpeIssueView,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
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
import { ROUTES } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import { getPpeIssue, getPpeIssueHistory, ppeKeys, transitionPpeIssue } from './api';
import { describePpeError } from './errors';
import { PpeRenewalBadge, PpeStatusBadge } from './PpeBadges';

/** `/ppe-issues/:id`: an article issued to a person, its renewal, its return or loss. */
export default function PpeIssuePage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const issue = useQuery({
    queryKey: ppeKeys.detail(id),
    queryFn: ({ signal }) => getPpeIssue(id, signal),
  });
  const data = issue.data;
  const title = data ? t('ppe.issuePage.title', { number: data.number }) : '…';
  usePageTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <Link to={ROUTES.ppeIssues} className={buttonClasses({ variant: 'secondary' })}>
            {t('ppe.back')}
          </Link>
        }
      />
      <ListStates
        isPending={issue.isPending}
        error={issue.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void issue.refetch()}
      >
        {data ? <IssueBody issue={data} /> : null}
      </ListStates>
    </>
  );
}

function IssueBody({ issue }: { issue: PpeIssueView }) {
  const { t } = useTranslation();
  const [transition, setTransition] = useState<PpeIssueAction | null>(null);
  return (
    <div className="flex flex-col gap-6">
      <Summary issue={issue} />
      {issue.availableActions.length > 0 ? (
        <Card title={t('ppe.actions.title')}>
          <div className="flex flex-wrap gap-3">
            {issue.availableActions.map((action) => (
              <Button
                key={action}
                variant={action === 'return' ? 'primary' : 'secondary'}
                onClick={() => setTransition(action)}
              >
                {t(`ppe.actions.${action}.label`)}
              </Button>
            ))}
          </div>
        </Card>
      ) : null}
      <HistoryCard issue={issue} />
      {transition ? (
        <TransitionDialog
          issue={issue}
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

function Summary({ issue }: { issue: PpeIssueView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const day = (value: string) => formatCalendarDate(value, locale);
  return (
    <Card>
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Item label={t('ppe.fields.person')}>
          {t('ppe.personName', {
            last: issue.person.lastName,
            first: issue.person.firstName,
            number: issue.person.number,
          })}
        </Item>
        <Item label={t('ppe.fields.item')}>
          {`${issue.item.code} — ${classificationLabel(issue.item, locale)}`}
        </Item>
        <Item label={t('ppe.fields.size')}>{issue.size ?? '—'}</Item>
        <Item label={t('ppe.fields.site')}>{issue.site.name}</Item>
        <Item label={t('ppe.fields.issuedOn')}>{day(issue.issuedOn)}</Item>
        <Item label={t('ppe.fields.dueOn')}>
          <span className="flex flex-wrap items-center gap-2">
            {issue.dueOn ? day(issue.dueOn) : t('ppe.items.notRenewed')}
            <PpeRenewalBadge renewal={issue.renewal} />
          </span>
        </Item>
        <Item label={t('ppe.fields.status')}>
          <PpeStatusBadge status={issue.status} />
        </Item>
        {issue.returnedOn ? (
          <Item label={t('ppe.fields.returnedOn')}>{day(issue.returnedOn)}</Item>
        ) : null}
        {issue.lostOn ? <Item label={t('ppe.fields.lostOn')}>{day(issue.lostOn)}</Item> : null}
        {issue.lossReason ? (
          <Item label={t('ppe.fields.lossReason')}>{issue.lossReason}</Item>
        ) : null}
        <Item label={t('ppe.fields.createdBy')}>
          {t('ppe.byOn', {
            who: issue.createdBy.email,
            when: formatDateTime(issue.createdAt, { locale, timeZone: issue.site.timeZone }),
          })}
        </Item>
      </dl>
    </Card>
  );
}

function TransitionDialog({
  issue,
  transition,
  onClose,
}: {
  issue: PpeIssueView;
  transition: PpeIssueAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const needsReason = PPE_ISSUE_ACTIONS_REQUIRING_REASON.includes(transition);
  const [on, setOn] = useState(issue.today);
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const outOfRange = on !== '' && (on > issue.today || on < issue.issuedOn);
  const apply = useMutation({
    mutationFn: () => {
      const body = {
        action: transition,
        version: issue.version,
        on,
        ...(needsReason ? { reason: reason.trim() } : {}),
      };
      return transitionPpeIssue(issue.id, body, keys.keyFor(['transition', issue.id, body]));
    },
    onSuccess: (result) => {
      keys.reset();
      queryClient.setQueryData(ppeKeys.detail(result.id), result);
      void queryClient.invalidateQueries({ queryKey: ppeKeys.history(result.id) });
      void queryClient.invalidateQueries({ queryKey: [...ppeKeys.all, 'list'] });
      onClose();
    },
    // What the server knows may differ from the screen (another device): read it again.
    onError: () => void queryClient.invalidateQueries({ queryKey: ppeKeys.detail(issue.id) }),
  });
  return (
    <Dialog
      open
      title={t(`ppe.actions.${transition}.title`, { number: issue.number })}
      description={t(`ppe.actions.${transition}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('ppe.cancel')}
          </Button>
          <Button
            loading={apply.isPending}
            onClick={() => {
              if (on === '' || outOfRange || (needsReason && !reason.trim())) {
                setShowErrors(true);
                return;
              }
              apply.mutate();
            }}
          >
            {t(`ppe.actions.${transition}.confirm`)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextField
          type="date"
          label={t(`ppe.actions.${transition}.day`)}
          hint={t('ppe.fields.dayHint', { zone: issue.site.timeZone })}
          value={on}
          min={issue.issuedOn}
          max={issue.today}
          disabled={apply.isPending}
          error={
            showErrors && on === ''
              ? t('ppe.fields.required')
              : showErrors && outOfRange
                ? t('ppe.actions.dayOutOfRange')
                : undefined
          }
          onChange={(event) => setOn(event.target.value)}
        />
        {needsReason ? (
          <TextAreaField
            label={t('ppe.actions.reason')}
            value={reason}
            rows={4}
            maxLength={PPE_REASON_MAX_LENGTH}
            disabled={apply.isPending}
            error={showErrors && !reason.trim() ? t('ppe.actions.reasonMissing') : undefined}
            onChange={(event) => setReason(event.target.value)}
          />
        ) : null}
        <div role="alert">
          {apply.error ? <Notice tone="danger">{describePpeError(apply.error, t)}</Notice> : null}
        </div>
      </div>
    </Dialog>
  );
}

const KNOWN_EVENTS = new Set(['created', 'returned', 'lost']);

function HistoryCard({ issue }: { issue: PpeIssueView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const history = useQuery({
    queryKey: ppeKeys.history(issue.id),
    queryFn: ({ signal }) => getPpeIssueHistory(issue.id, signal),
  });
  return (
    <Card title={t('ppe.history.title')}>
      <ListStates
        isPending={history.isPending}
        error={history.error}
        isEmpty={history.data?.length === 0}
        emptyTitle={t('ppe.history.empty')}
        onRetry={() => void history.refetch()}
      >
        <ol className="flex flex-col gap-4 border-l-2 border-line pl-4">
          {history.data?.map((entry) => {
            const event = entry.action.replace(/^ppe_issue\./, '');
            return (
              <li key={entry.id} className="flex flex-col gap-1">
                <p className="font-medium text-fg">
                  {KNOWN_EVENTS.has(event) ? t(`ppe.history.${event as 'created'}`) : entry.action}
                </p>
                {entry.reason ? (
                  <p className="break-words whitespace-pre-wrap text-fg">
                    {t('ppe.history.reason', { reason: entry.reason })}
                  </p>
                ) : null}
                <p className="text-sm text-fg-muted">
                  {formatDateTime(entry.occurredAt, { locale, timeZone: issue.site.timeZone })}
                  {' · '}
                  {entry.actorEmail ?? t('ppe.history.system')}
                </p>
              </li>
            );
          })}
        </ol>
      </ListStates>
    </Card>
  );
}
