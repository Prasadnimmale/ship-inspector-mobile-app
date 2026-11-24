import { useInspection } from '../services/InspectionContext';

export function useInspectionState() {
  return useInspection();
}
