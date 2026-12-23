export interface UpdateSettings { revision: number; startupDelayMinutes: number;
  checkMode: 'EVERY_STARTUP' | 'INTERVAL_DAYS'; intervalDays: number | null }
export interface UpdateContext { key: string; sessionEpoch: number }
export type MethodSupport = 'SUPPORTED' | 'UNSUPPORTED' | null;
export interface UpdateState { settings: UpdateSettings | null; lastSuccessfulCheckMs: number | null; changedCategories?: string[]; methodSupport?:MethodSupport }
export interface UpdateCheck { settings: UpdateSettings; changedCategories: string[]; checkedAtMs?: number; methodSupport?:MethodSupport }
export interface CatalogUpdatePort {
  readState(context: UpdateContext): Promise<UpdateState>;
  check(context: UpdateContext): Promise<UpdateCheck>;
  commitSuccess(context: UpdateContext, result: UpdateCheck, checkedAtMs: number): Promise<void>;
}
export interface UpdateCompanion {
  lastSuccessfulCheckMs: number | null; lastError: string;
  onLogin(context: UpdateContext): Promise<void>;
  checkNow(context: UpdateContext): Promise<void|boolean>;
  logout(): void;
}
export class CatalogUpdateWorkflow {
  changedCategories: string[] = [];
  lastError = '';
  methodSupport:MethodSupport = null;
  private context: UpdateContext | null = null;
  private state: UpdateState | null = null;
  private generation = 0;
  private loggedInAt = 0;
  private startupChecked = false;
  private companionStartupChecked = false;
  private suspended = false;
  private companionSuspended = false;
  private companionDeferredUntil = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inFlight: Promise<void> | null = null;
  constructor(private readonly port: CatalogUpdatePort, private readonly companion?: UpdateCompanion) {}

  async onLogin(context: UpdateContext): Promise<void> {
    if (this.context?.key === context.key && this.context.sessionEpoch === context.sessionEpoch) return;
    this.logout();
    this.context = { ...context }; this.loggedInAt = Date.now();
    const generation = this.generation;
    try {
      const [state] = await Promise.all([this.port.readState(context), this.companion?.onLogin(context)]);
      if (generation !== this.generation) return;
      this.state = state;
      this.changedCategories = [...(state.changedCategories ?? [])];
      this.methodSupport = state.methodSupport ?? null;
      this.schedule();
    } catch {
      if (generation === this.generation) this.lastError = '检查失败，请稍后重试。';
    }
  }

  private cancelTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    this.cancelTimer();
    const settings = this.state?.settings;
    if (!this.context || !settings) return; // No client-owned formal defaults.
    const firstDue = this.loggedInAt + settings.startupDelayMinutes * 60000;
    const next = (last:number|null|undefined, checked:boolean, suspended:boolean) =>
      suspended || settings.checkMode === 'EVERY_STARTUP' && checked ? Infinity
      : settings.checkMode === 'INTERVAL_DAYS' && last !== null && last !== undefined
      ? Math.max(firstDue, last + settings.intervalDays! * 86400000) : firstDue;
    const dataDue = next(this.state?.lastSuccessfulCheckMs, this.startupChecked, this.suspended);
    const softwareDue = this.companion ? Math.max(this.companionDeferredUntil,next(this.companion.lastSuccessfulCheckMs, this.companionStartupChecked, this.companionSuspended)) : Infinity;
    const due = Math.min(dataDue, softwareDue);
    if (!Number.isFinite(due)) return;
    const generation = this.generation;
    const arm = () => {
      if (generation !== this.generation) return;
      const remaining = Math.max(0, due - Date.now());
      // Browsers clamp long timers; split waits without changing the formal N-day rule.
      this.timer = setTimeout(() => {
        this.timer = null;
        if (generation !== this.generation) return;
        if (Date.now() < due) arm();
        else void this.performCheck(dataDue <= Date.now(), softwareDue <= Date.now());
      }, Math.min(remaining, 2147483647));
    };
    arm();
  }

  checkNow(): Promise<void> {
    return this.performCheck(true, Boolean(this.companion));
  }

  private performCheck(checkData:boolean, checkSoftware:boolean): Promise<void> {
    if (!this.context) return Promise.resolve();
    if (this.inFlight) return this.inFlight;
    this.cancelTimer();
    const context = { ...this.context }, generation = this.generation;
    const task = (async () => {
      const data = (async () => {
      if (!checkData) return;
      this.startupChecked = true; this.suspended = false;
      try {
        const result = await this.port.check(context);
        if (generation !== this.generation) return;
        const checkedAtMs = result.checkedAtMs ?? Date.now();
        await this.port.commitSuccess(context, result, checkedAtMs);
        if (generation !== this.generation) return;
        this.state = { settings: result.settings, lastSuccessfulCheckMs: checkedAtMs };
        this.changedCategories = [...result.changedCategories]; this.lastError = '';
        this.methodSupport = result.methodSupport ?? null;
      } catch {
        // Failure must not advance success. Explicit check or next login may retry.
        if (generation === this.generation) { this.lastError = '检查失败，请稍后重试。'; this.suspended = true; }
      }
      })();
      const software = (async () => {
        if (!checkSoftware || !this.companion) return;
        this.companionStartupChecked = true;
        let checked:void|boolean;
        try { checked=await this.companion.checkNow(context); }
        catch { if (generation === this.generation) this.companionSuspended = true; return; }
        if (generation === this.generation) {
          this.companionSuspended = Boolean(this.companion.lastError);
          // Busy is not success/failure. Reuse the one timer, with a bounded
          // quiet wait, instead of repeatedly arming an already-expired due time.
          this.companionDeferredUntil=checked===false?Date.now()+60000:0;
          if(checked===false)this.companionStartupChecked=false;
        }
      })();
      await Promise.all([data, software]);
      if (generation === this.generation) this.schedule();
    })();
    this.inFlight = task;
    void task.finally(() => { if (this.inFlight === task) this.inFlight = null; });
    return task;
  }

  logout(): void {
    this.generation++; this.cancelTimer(); this.context = null; this.state = null;
    this.inFlight = null; this.startupChecked = false; this.changedCategories = []; this.lastError = '';
    this.suspended = false; this.companionSuspended = false; this.companionStartupChecked = false; this.companion?.logout();
    this.companionDeferredUntil=0;
    this.methodSupport=null;
  }
}
