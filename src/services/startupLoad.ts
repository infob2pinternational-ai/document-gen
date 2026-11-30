/**
 * What the app loads for the active company right after sign-in, in the order that keeps the first screen fast.
 *
 * Finance tables are only needed on the finance screens, and each of those subscribes to the finance service and
 * redraws when the data arrives, so they load in the background once the first screen's data is in. The CRM
 * records and the company's documents, customers and services do not depend on each other, so they load together;
 * the first screen waits for both.
 * (Before, all of these ran one after another and the loading screen stayed until the last one finished.)
 */
export async function loadActiveCompanyData(companyId: string, loaders: {
  hydrateFinance: (companyId: string) => Promise<void>;
  hydrateCrm: (companyId: string) => Promise<void>;
  refreshCompany: (companyId: string) => Promise<unknown>;
}): Promise<void> {
  // Finance starts only once the first screen's data is in, so its ~16 table reads do not compete with it.
  // hydrateFinance reports its own failures and keeps the local copy, so it is neither awaited nor allowed to throw here.
  const startFinance = () => { void loaders.hydrateFinance(companyId).catch(() => {}); };
  try {
    await Promise.all([loaders.hydrateCrm(companyId), loaders.refreshCompany(companyId)]);
  } finally {
    startFinance();
  }
}
