import { type DocumentView, formatDateTime } from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, Notice, SelectField } from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys } from '../../lib/api';
import { ListStates } from '../access/ListStates';
import {
  addRecipients,
  documentKeys,
  getDocumentHistory,
  getRecipients,
  listCandidates,
  removeRecipient,
} from './api';
import { describeDocumentError } from './errors';

/** Who the document is distributed to, and who has read its current version. */
export function RecipientsCard({
  document,
  timeZone,
}: {
  document: DocumentView;
  timeZone: string;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [chosen, setChosen] = useState('');
  const archived = document.archivedAt !== null;

  const recipients = useQuery({
    queryKey: documentKeys.recipients(document.id),
    queryFn: ({ signal }) => getRecipients(document.id, signal),
  });
  const candidates = useQuery({
    queryKey: documentKeys.candidates(document.id, 'recipient'),
    queryFn: ({ signal }) => listCandidates(document.id, 'recipient', signal),
    enabled: !archived,
  });

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: documentKeys.recipients(document.id) });
    await queryClient.invalidateQueries({ queryKey: documentKeys.history(document.id) });
  }

  const add = useMutation({
    mutationFn: (userId: string) =>
      addRecipients(document.id, [userId], keys.keyFor(['recipients', 'add', userId])),
    onSuccess: async (result) => {
      queryClient.setQueryData(documentKeys.recipients(document.id), result);
      setChosen('');
      await refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (userId: string) =>
      removeRecipient(document.id, userId, keys.keyFor(['recipients', 'remove', userId])),
    onSuccess: async (result) => {
      queryClient.setQueryData(documentKeys.recipients(document.id), result);
      keys.reset();
      await refresh();
    },
  });

  const view = recipients.data;
  const present = new Set(view?.recipients.map((recipient) => recipient.user.id) ?? []);
  const options = (candidates.data ?? []).filter((person) => !present.has(person.id));
  const date = (iso: string) => formatDateTime(iso, { locale, timeZone });

  return (
    <Card className="mb-6" title={t('documents.recipients.title')}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-fg-muted">{t('documents.recipients.intro')}</p>
        <ListStates
          isPending={recipients.isPending}
          error={recipients.error}
          isEmpty={false}
          emptyTitle=""
          onRetry={() => void recipients.refetch()}
        >
          {view ? (
            <>
              <p className="text-fg" role="status">
                {view.currentVersionNumber === null
                  ? t('documents.recipients.noCurrent')
                  : t('documents.recipients.count', {
                      acknowledged: view.acknowledged,
                      total: view.recipients.length,
                      number: view.currentVersionNumber,
                    })}
              </p>
              {view.recipients.length === 0 ? (
                <p className="text-fg-muted">{t('documents.recipients.empty')}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[36rem] text-left text-sm">
                    <thead className="border-b border-line tracking-wide text-fg-muted uppercase">
                      <tr>
                        {(['user', 'addedAt', 'reading', 'actions'] as const).map((column) => (
                          <th key={column} scope="col" className="px-3 py-3 font-semibold">
                            {t(`documents.recipients.columns.${column}`)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {view.recipients.map((recipient) => (
                        <tr
                          key={recipient.user.id}
                          className="border-b border-line last:border-b-0"
                        >
                          <td className="px-3 py-2.5 break-all text-fg">{recipient.user.email}</td>
                          <td className="px-3 py-2.5 font-mono whitespace-nowrap text-fg">
                            {date(recipient.addedAt)}
                          </td>
                          <td className="px-3 py-2.5 text-fg">
                            {recipient.acknowledgedAt
                              ? t('documents.recipients.read', {
                                  date: date(recipient.acknowledgedAt),
                                })
                              : view.currentVersionNumber === null
                                ? '—'
                                : t('documents.recipients.unread')}
                          </td>
                          <td className="px-3 py-2.5">
                            <Button
                              variant="ghost"
                              aria-label={t('documents.recipients.removeLabel', {
                                email: recipient.user.email,
                              })}
                              disabled={remove.isPending}
                              onClick={() => remove.mutate(recipient.user.id)}
                            >
                              {t('documents.recipients.remove')}
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : null}
        </ListStates>

        {!archived && candidates.data ? (
          options.length === 0 ? (
            <p className="text-sm text-fg-muted">{t('documents.recipients.noCandidates')}</p>
          ) : (
            <div className="flex flex-wrap items-end gap-2">
              <SelectField
                size="md"
                label={t('documents.recipients.addField')}
                value={chosen}
                disabled={add.isPending}
                onChange={(event) => setChosen(event.target.value)}
              >
                <option value="">{t('documents.recipients.choose')}</option>
                {options.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.email}
                  </option>
                ))}
              </SelectField>
              <Button
                variant="secondary"
                disabled={!chosen}
                loading={add.isPending}
                onClick={() => add.mutate(chosen)}
              >
                {t('documents.recipients.add')}
              </Button>
            </div>
          )
        ) : null}
        <div role="alert">
          {add.error || remove.error ? (
            <Notice tone="danger">{describeDocumentError(add.error ?? remove.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Card>
  );
}

const KNOWN_EVENTS = new Set([
  'created',
  'archived',
  'restored',
  'version_added',
  'version_submitted',
  'version_reviewed',
  'version_returned',
  'version_abandoned',
  'version_published',
  'recipient_added',
  'recipient_removed',
  'acknowledged',
]);

/** What happened to the document, as the audit log tells it (what the caller may see). */
export function DocumentHistoryCard({
  document,
  timeZone,
}: {
  document: DocumentView;
  timeZone: string;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const history = useQuery({
    queryKey: documentKeys.history(document.id),
    queryFn: ({ signal }) => getDocumentHistory(document.id, signal),
  });
  return (
    <Card className="mb-6" title={t('documents.history.title')}>
      <ListStates
        isPending={history.isPending}
        error={history.error}
        isEmpty={history.data?.length === 0}
        emptyTitle={t('documents.history.empty')}
        onRetry={() => void history.refetch()}
      >
        <ol className="flex flex-col gap-4 border-l-2 border-line pl-4">
          {history.data?.map((entry) => {
            const event = entry.action.replace(/^document\./, '');
            return (
              <li key={entry.id} className="flex flex-col gap-1">
                <p className="font-medium break-words text-fg">
                  {KNOWN_EVENTS.has(event)
                    ? t(`documents.history.events.${event as 'created'}`)
                    : entry.action}
                  {entry.versionNumber !== null
                    ? ` — ${t('documents.history.version', { number: entry.versionNumber })}`
                    : ''}
                  {entry.userEmail ? ` — ${entry.userEmail}` : ''}
                </p>
                {entry.reason ? (
                  <p className="break-words whitespace-pre-wrap text-fg">
                    {t('documents.history.reason', { reason: entry.reason })}
                  </p>
                ) : null}
                <p className="text-sm text-fg-muted">
                  {formatDateTime(entry.occurredAt, { locale, timeZone })}
                  {' · '}
                  {entry.actorEmail ?? t('documents.history.system')}
                </p>
              </li>
            );
          })}
        </ol>
      </ListStates>
    </Card>
  );
}
