import { formInspectionJobStatus } from '@applypilot/discovery/background-job-service';
import { backgroundStatusRoute } from '../../../../_lib/background-status-api';

export const runtime = 'nodejs';
export const GET = backgroundStatusRoute(formInspectionJobStatus);
