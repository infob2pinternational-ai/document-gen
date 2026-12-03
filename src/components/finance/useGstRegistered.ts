import { useEffect, useState } from 'react';
import { financeService } from '../../services/financeService';

/** True when the active company is GST-registered (its profile has a GSTIN). */
export function useGstRegistered(): boolean {
  const [registered, setRegistered] = useState(financeService.isGstRegistered());
  useEffect(() => financeService.subscribe(() => setRegistered(financeService.isGstRegistered())), []);
  return registered;
}
