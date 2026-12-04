import { type IncidentView } from '@qhse/shared';
import { useQueryClient } from '@tanstack/react-query';
import { RecordAttachments, type RecordFileSource } from '../../components/RecordAttachments';
import {
  addAttachment,
  incidentKeys,
  listAttachments,
  removeAttachment,
  requestAttachmentLink,
} from './api';
import { describeIncidentError, incidentErrorReason } from './errors';

/** Photos and documents of an incident (lot P2-04). */
export function IncidentAttachments({ incident }: { incident: IncidentView }) {
  const queryClient = useQueryClient();
  const source: RecordFileSource = {
    queryKey: incidentKeys.attachments(incident.id),
    list: (signal) => listAttachments(incident.id, signal),
    add: (upload) => addAttachment({ ...upload, incidentId: incident.id }),
    remove: (itemId, key) => removeAttachment(incident.id, itemId, key),
    link: (itemId) => requestAttachmentLink(incident.id, itemId),
    errorReason: incidentErrorReason,
    describeError: describeIncidentError,
    onChanged: () =>
      void queryClient.invalidateQueries({ queryKey: incidentKeys.history(incident.id) }),
  };
  return (
    <RecordAttachments
      source={source}
      labels="incidents.attachments"
      timeZone={incident.siteTimeZone}
    />
  );
}
