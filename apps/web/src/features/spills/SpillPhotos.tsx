import type { SpillView } from '@qhse/shared';
import { useQueryClient } from '@tanstack/react-query';
import { RecordAttachments, type RecordFileSource } from '../../components/RecordAttachments';
import {
  addSpillPhoto,
  listSpillPhotos,
  removeSpillPhoto,
  requestSpillPhotoLink,
  spillKeys,
} from './api';
import { describeSpillError, spillErrorReason } from './errors';

/** Photos and documents of a spill (lot P4-07). */
export function SpillPhotos({ spill }: { spill: SpillView }) {
  const queryClient = useQueryClient();
  const source: RecordFileSource = {
    queryKey: spillKeys.photos(spill.id),
    list: (signal) => listSpillPhotos(spill.id, signal),
    add: (upload) => addSpillPhoto({ ...upload, spillId: spill.id }),
    remove: (itemId, key) => removeSpillPhoto(spill.id, itemId, key),
    link: (itemId) => requestSpillPhotoLink(spill.id, itemId),
    errorReason: spillErrorReason,
    describeError: describeSpillError,
    onChanged: () => void queryClient.invalidateQueries({ queryKey: spillKeys.history(spill.id) }),
  };
  return (
    <RecordAttachments source={source} labels="spills.photos" timeZone={spill.site.timeZone} />
  );
}
