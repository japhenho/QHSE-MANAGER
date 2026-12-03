import { DataStates, type DataStatesProps } from '../../components/ui';
import { describeAccessError } from './labels';

/** `DataStates` with the error texts of access management (reasons, 403, 404). */
export function ListStates(props: Omit<DataStatesProps, 'describeError'>) {
  return <DataStates {...props} describeError={describeAccessError} />;
}
