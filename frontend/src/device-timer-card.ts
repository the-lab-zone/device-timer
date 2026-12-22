import { LitElement, css, html, nothing } from 'lit';
import { isDevice, remaining, validMinutes, MAX_MINUTES, LIST_TIMEOUT_MS, ACTION_TIMEOUT_MS, RequestTimeout, withTimeout } from './utils.ts';

type State = { state: string; attributes: { friendly_name?: string } };
type TimerEvent = { data: { entity_id: string } };
type TimerConnection = {
  subscribeEvents<T>(callback: (event: T) => void, eventType: string): Promise<() => Promise<void>>;
};
type Hass = {
  states: Record<string, State>;
  language: string;
  user?: { is_admin: boolean };
  connection?: TimerConnection;
  callWS<T>(message: Record<string, unknown>): Promise<T>;
};
type Timer = { entity_id: string; action: 'turn_on' | 'turn_off'; execute_at: string; revision: string };
type Config = { type?: string; entity?: string; entities?: string[]; title?: string; compact?: boolean };
const en = {
  title: 'Device timers', entity: 'Device', select: 'Choose a light or switch', action: 'Action',
  on: 'Turn on', off: 'Turn off', minutes: 'Minutes', start: 'Start timer', replace: 'Replace timer',
  cancel: 'Cancel', extend: 'Extend', active: 'Active timers', empty: 'No active timers',
  admin: 'Administrator access is required.', failed: 'Could not load timers.', error: 'Timer action failed.',
  refresh: 'Refresh', loading: 'Loading timers…', expired: 'Expired / executing',
  replaceConfirm: 'Replace the existing timer for this device?', cancelConfirm: 'Cancel this timer?',
  invalid: 'Choose an available device and a duration from 1 to 10080 minutes.',
  newTimer: 'New timer', close: 'Close', stateOn: 'On', stateOff: 'Off', unavailable: 'Unavailable',
  turnOnIn: 'Turn on in', turnOffIn: 'Turn off in',
  timeout: 'Request timed out.', uncertain: 'No action confirmation received. Check active timers before trying again.',
};
const pt: typeof en = {
  title: 'Timers de dispositivos', entity: 'Dispositivo', select: 'Selecione uma luz ou interruptor', action: 'Ação',
  on: 'Ligar', off: 'Desligar', minutes: 'Minutos', start: 'Iniciar timer', replace: 'Substituir timer',
  cancel: 'Cancelar', extend: 'Estender', active: 'Timers ativos', empty: 'Nenhum timer ativo',
  admin: 'É necessário acesso de administrador.', failed: 'Não foi possível carregar os timers.', error: 'A ação do timer falhou.',
  refresh: 'Atualizar', loading: 'Carregando timers…', expired: 'Expirado / executando',
  replaceConfirm: 'Substituir o timer atual deste dispositivo?', cancelConfirm: 'Cancelar este timer?',
  invalid: 'Selecione um dispositivo disponível e uma duração de 1 a 10080 minutos.',
  newTimer: 'Novo timer', close: 'Fechar', stateOn: 'Ligado', stateOff: 'Desligado', unavailable: 'Indisponível',
  turnOnIn: 'Ligar em', turnOffIn: 'Desligar em',
  timeout: 'A solicitação excedeu o tempo limite.', uncertain: 'Não foi recebida confirmação da ação. Confira os timers ativos antes de tentar novamente.',
};

class DeviceTimerCard extends LitElement {
  static properties = { hass: { attribute: false }, config: { state: true }, selected: { state: true },
    action: { state: true }, minutes: { state: true }, timers: { state: true }, busy: { state: true },
    loadError: { state: true }, actionError: { state: true }, ready: { state: true }, now: { state: true }, editorOpen: { state: true } };
  declare hass?: Hass;
  declare config: Config;
  declare selected: string;
  declare action: 'turn_on' | 'turn_off';
  declare minutes: number;
  declare timers: Timer[];
  declare busy: boolean;
  declare loadError: string;
  declare actionError: string;
  declare ready: boolean;
  declare now: number;
  declare editorOpen: boolean;
  private clock?: ReturnType<typeof setInterval>;
  private poll?: ReturnType<typeof setInterval>;
  private request = 0;
  private loadedUser?: boolean;
  private loadedConnection?: TimerConnection;
  private subscription = 0;
  private unsubscribe?: () => Promise<void>;
  private pendingStart?: { entity: string; action: Timer['action']; previousRevision?: string };

  constructor() {
    super(); this.config = {}; this.selected = ''; this.action = 'turn_off'; this.minutes = 30;
    this.timers = []; this.busy = false; this.loadError = ''; this.actionError = ''; this.ready = false; this.now = Date.now(); this.editorOpen = false;
  }
  static styles = css`
    :host { display: block; color: var(--primary-text-color); }
    ha-card { padding: 16px; display: grid; gap: 16px; }
    header, .row, .actions { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    h2 { font-size: 1.2rem; font-weight: 600; margin: 0; } h3 { font-size: 1rem; margin: 0; }
    form, .list { display: grid; gap: 12px; } .fields { display: grid; grid-template-columns: repeat(auto-fit,minmax(120px,1fr)); gap: 8px; }
    label { display: grid; gap: 4px; min-width: 0; font-size: .85rem; color: var(--secondary-text-color); }
    select, input, button { font: inherit; min-height: 40px; border-radius: 8px; padding: 8px; border: 1px solid var(--divider-color,#888); background: var(--card-background-color); color: var(--primary-text-color); box-sizing: border-box; }
    select, input { width: 100%; } button { cursor: pointer; } button:disabled { opacity: .55; cursor: default; }
    button.primary { background: var(--primary-color,#1677bd); color: var(--text-primary-color,#fff); border-color: transparent; }
    button.danger { color: var(--error-color,#d32f2f); } .timer { border-top: 1px solid var(--divider-color); padding-top: 12px; display: grid; gap: 8px; }
    .secondary { color: var(--secondary-text-color); font-size: .85rem; }
    .countdown { font-variant-numeric: tabular-nums; font-size: 1.2rem; font-weight: 600; }
    .error { color: var(--error-color,#d32f2f); overflow-wrap: anywhere; } .device { overflow-wrap: anywhere; min-width: 0; flex: 1; }
    button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid var(--primary-color); }
    .compact { gap: 8px; padding: 12px; }
    .compact header { flex-wrap: wrap; }
    .compact h2 { font-size: 1rem; overflow-wrap: anywhere; }
    .compact-heading { display: flex; align-items: center; gap: 10px; min-width: 0; flex: 1; }
    .compact-heading ha-icon { color: var(--primary-color); --mdc-icon-size: 24px; flex-shrink: 0; }
    .compact-heading ha-icon.on { color: var(--state-active-color, var(--primary-color)); }
    .compact-heading > div { min-width: 0; }
    .compact form, .compact .list { gap: 8px; }
    .compact .timer { gap: 6px; padding-top: 8px; }
    .compact .timer .actions { justify-content: flex-start; gap: 4px; }
    .compact .timer .actions button { flex: 1 1 auto; min-height: 40px; }
    .compact .countdown { color: var(--primary-color); font-size: 1.25rem; }
    .compact .presets { display: grid; grid-template-columns: repeat(auto-fit,minmax(48px,1fr)); gap: 4px; }
    .compact .presets button[aria-pressed="true"] { border-color: var(--primary-color); color: var(--primary-color); font-weight: 600; }
    .compact .timer-trigger { display: flex; align-items: center; justify-content: center; gap: 4px; min-width: 40px; }
    .compact .timer-trigger ha-icon { --mdc-icon-size: 18px; }
    .editor-controls { display: grid; }
    .compact .editor-controls { display: flex; gap: 8px; flex-wrap: wrap; }
    .compact .editor-controls button.primary { flex: 1; }
    .compact .refresh-icon { min-width: 40px; }
    .compact .refresh-icon ha-icon { --mdc-icon-size: 20px; }
  `;
  setConfig(config: Config) {
    if (config.entity !== undefined && (typeof config.entity !== 'string' || !isDevice(config.entity))) throw new Error('entity must be a light or switch');
    if (config.entities && (!Array.isArray(config.entities) || config.entities.some(e => typeof e !== 'string' || !isDevice(e)))) throw new Error('entities must contain light or switch IDs');
    this.config = { ...config }; this.selected = config.entity ?? ''; this.editorOpen = false;
  }
  getCardSize() { return this.config.compact ? 2 : 5; }
  connectedCallback() {
    super.connectedCallback();
    this.clock = setInterval(() => { this.now = Date.now(); }, 1000);
    // Reads must continue, even while a mutation acknowledgement is pending.
    this.poll = setInterval(() => { void this.refresh(); }, 10000);
    this.syncConnection();
  }
  disconnectedCallback() {
    clearInterval(this.clock); clearInterval(this.poll); this.request++; this.loadedUser = undefined;
    this.loadedConnection = undefined; this.stopListening();
    super.disconnectedCallback();
  }
  protected updated() { this.syncConnection(); }
  private syncConnection() {
    if (!this.isConnected) return;
    const admin = this.hass?.user?.is_admin;
    const connection = this.hass?.connection;
    if (admin === this.loadedUser && connection === this.loadedConnection) return;
    this.stopListening(); this.request++;
    this.loadedUser = admin; this.loadedConnection = connection;
    this.timers = []; this.ready = false;
    if (!admin) return;
    if (connection) this.listen(connection);
    void this.refresh();
  }
  private listen(connection: TimerConnection) {
    const subscription = ++this.subscription;
    // Events are invalidation hints. Always read authoritative server state;
    // the 10-second poll remains a fallback for lost events or subscriptions.
    void connection.subscribeEvents<TimerEvent>(event => {
      if (subscription === this.subscription && this.isConnected && this.hass?.user?.is_admin &&
          this.allowed(event.data.entity_id)) void this.refresh();
    }, 'device_timer_event').then(unsubscribe => {
      if (subscription !== this.subscription) void unsubscribe().catch(() => {});
      else this.unsubscribe = unsubscribe;
    }).catch(() => { /* Polling works if the subscription is unavailable. */ });
  }
  private stopListening() {
    this.subscription++;
    if (this.unsubscribe) void this.unsubscribe().catch(() => {});
    this.unsubscribe = undefined;
  }
  private get t() { return this.hass?.language.toLowerCase().startsWith('pt') ? pt : en; }
  private async refresh() {
    if (!this.hass?.user?.is_admin || !this.isConnected) return;
    const seq = ++this.request;
    try {
      const result = await withTimeout(this.hass.callWS<{ response: { timers: Timer[] } }>({ type: 'call_service', domain: 'device_timer', service: 'list', return_response: true }), LIST_TIMEOUT_MS);
      if (seq !== this.request) return;
      this.timers = result.response.timers; this.loadError = ''; this.ready = true;
      // Collapse a pending start when an authoritative read sees a new timer.
      // This does not acknowledge our mutation: an independent actor may have
      // created it. A missing action response still gets an uncertainty error.
      const pending = this.pendingStart;
      if (pending && this.timers.some(timer => timer.entity_id === pending.entity &&
          timer.action === pending.action && timer.revision !== pending.previousRevision)) this.editorOpen = false;
    } catch (err) {
      if (seq !== this.request) return;
      this.loadError = `${this.t.failed} ${err instanceof RequestTimeout ? this.t.timeout : this.describe(err)}`; this.ready = false;
    }
  }
  private describe(error: unknown) { return error && typeof error === 'object' && 'message' in error ? String(error.message) : ''; }
  private async mutate(service: string, data: Record<string, unknown>) {
    if (!this.hass?.user?.is_admin || this.busy || !this.ready) return false;
    this.busy = true; this.actionError = ''; this.request++;
    try {
      await withTimeout(this.hass.callWS({ type: 'call_service', domain: 'device_timer', service, service_data: data }), ACTION_TIMEOUT_MS);
      if (service === 'start') this.editorOpen = false;
      return true;
    }
    catch (err) { this.actionError = err instanceof RequestTimeout ? this.t.uncertain : `${this.t.error} ${this.describe(err)}`; return false; }
    finally { await this.refresh(); this.busy = false; }
  }
  private allowed(entity: string) { return isDevice(entity) && (!this.config.entity || entity === this.config.entity) && (!this.config.entities || this.config.entities.includes(entity)); }
  private name(entity: string) { return this.hass?.states[entity]?.attributes.friendly_name || entity; }
  private available(entity: string) { const state = this.hass?.states[entity]?.state; return Boolean(state && state !== 'unavailable' && state !== 'unknown'); }
  private async start(event: Event) {
    event.preventDefault();
    if (this.busy || !this.ready) return;
    const entity = this.selected;
    if (!this.allowed(entity) || !this.available(entity) || !validMinutes(this.minutes)) { this.actionError = this.t.invalid; return; }
    const existing = this.timers.find(timer => timer.entity_id === entity);
    const replace = !!existing;
    if (replace && !window.confirm(this.t.replaceConfirm)) return;
    this.pendingStart = { entity, action: this.action, previousRevision: existing?.revision };
    try { await this.mutate('start', { entity_id: entity, action: this.action, duration_seconds: this.minutes * 60, replace }); }
    finally { this.pendingStart = undefined; }
  }
  private async cancel(timer: Timer) {
    if (window.confirm(this.t.cancelConfirm)) await this.mutate('cancel', { entity_id: timer.entity_id });
  }
  private get status() {
    if (!this.config.entity) return '';
    const state = this.hass?.states[this.config.entity]?.state;
    return state === 'on' ? this.t.stateOn : state === 'off' ? this.t.stateOff : this.t.unavailable;
  }
  private renderForm(devices: string[], timers: Timer[], disabled: boolean) {
    const t = this.t;
    const replacing = timers.some(timer => timer.entity_id === this.selected);
    return html`<form @submit=${this.start}>
      ${this.config.entity ? nothing : html`<label>${t.entity}<select .value=${this.selected} @change=${(e: Event) => { this.selected = (e.target as HTMLSelectElement).value; }} ?disabled=${disabled}><option value="">${t.select}</option>${devices.map(e => html`<option value=${e}>${this.name(e)} (${e})</option>`)}</select></label>`}
      <div class="fields"><label>${t.action}<select .value=${this.action} @change=${(e: Event) => { this.action = (e.target as HTMLSelectElement).value as Timer['action']; }} ?disabled=${disabled}><option value="turn_off">${t.off}</option><option value="turn_on">${t.on}</option></select></label>
        <label>${t.minutes}<input type="number" min="1" max=${MAX_MINUTES} step="1" .value=${String(this.minutes)} @input=${(e: Event) => { this.minutes = Number((e.target as HTMLInputElement).value); }} ?disabled=${disabled} required></label></div>
      <div class=${this.config.compact ? 'presets' : 'actions'}>${[5, 15, 30, 60].map(m => html`<button type="button" aria-pressed=${this.minutes === m ? 'true' : 'false'} @click=${() => { this.minutes = m; }} ?disabled=${disabled}>${m} min</button>`)}</div>
      <div class="editor-controls">
        ${this.config.compact ? html`<button type="button" @click=${() => { this.editorOpen = false; }} ?disabled=${this.busy}>${t.close}</button>` : nothing}
        <button class="primary" type="submit" ?disabled=${disabled || !this.selected || !this.available(this.selected) || !validMinutes(this.minutes)}>${replacing ? t.replace : t.start}</button>
      </div>
    </form>`;
  }
  private renderTimers(timers: Timer[], disabled: boolean) {
    const t = this.t;
    const compact = this.config.compact;
    if (compact && this.config.entity && !timers.length) return nothing;
    return html`<section class="list" aria-label=${t.active}>
      ${compact ? nothing : html`<h3>${t.active} (${timers.length})</h3>`}
      ${this.ready && !timers.length ? html`<div class="secondary">${t.empty}</div>` : nothing}
      ${timers.map(timer => html`<div class="timer">
        <div class="row"><div class="device">
          ${compact && this.config.entity ? nothing : html`<strong>${this.name(timer.entity_id)}</strong>`}
          <div class="secondary">${compact ? (timer.action === 'turn_on' ? t.turnOnIn : t.turnOffIn) : (timer.action === 'turn_on' ? t.on : t.off)}${compact ? '' : ' · ' + new Date(timer.execute_at).toLocaleString(this.hass?.language)}</div>
        </div><span class="countdown">${remaining(timer.execute_at, this.now)}</span></div>
        <div class="actions"><button ?disabled=${disabled || Date.parse(timer.execute_at) <= this.now} @click=${() => this.mutate('extend', { entity_id: timer.entity_id, duration_seconds: 300 })}>+5 min</button><button ?disabled=${disabled || Date.parse(timer.execute_at) <= this.now} @click=${() => this.mutate('extend', { entity_id: timer.entity_id, duration_seconds: 900 })}>+15 min</button><button class="danger" ?disabled=${disabled} @click=${() => this.cancel(timer)}>${t.cancel}</button></div>
        ${Date.parse(timer.execute_at) <= this.now ? html`<span class="secondary">${t.expired}</span>` : nothing}
      </div>`)}
    </section>`;
  }
  protected render() {
    const t = this.t;
    if (!this.hass) return nothing;
    if (!this.hass.user?.is_admin) return html`<ha-card><p>${t.admin}</p></ha-card>`;
    const devices = Object.keys(this.hass.states).filter(e => this.allowed(e) && this.available(e)).sort((a, b) => this.name(a).localeCompare(this.name(b)));
    const timers = this.timers.filter(timer => this.allowed(timer.entity_id));
    const disabled = this.busy || !this.ready;
    const title = this.config.title ?? (this.config.entity ? this.name(this.config.entity) : t.title);
    const compact = this.config.compact;
    const trigger = this.config.entity && timers.length ? t.replace : t.newTimer;
    return html`<ha-card class=${compact ? 'compact' : ''}>
      ${compact ? html`<header>
        <div class="compact-heading"><ha-icon aria-hidden="true" class=${this.status === t.stateOn ? 'on' : ''} icon=${this.config.entity?.startsWith('light.') ? 'mdi:lightbulb-outline' : this.config.entity ? 'mdi:power-socket' : 'mdi:timer-outline'}></ha-icon>
          <div><h2>${title}</h2>${this.config.entity ? html`<div class="secondary">${this.status}</div>` : nothing}</div></div>
        <button class="timer-trigger" type="button" aria-label=${trigger} title=${trigger} aria-expanded=${this.editorOpen ? 'true' : 'false'} @click=${() => { this.editorOpen = !this.editorOpen; }} ?disabled=${disabled || (!!this.config.entity && !this.available(this.config.entity))}><ha-icon aria-hidden="true" icon="mdi:timer-outline"></ha-icon>${this.config.entity ? nothing : trigger}</button>
        ${!this.config.entity || this.loadError ? html`<button class="refresh-icon" type="button" aria-label=${t.refresh} title=${t.refresh} @click=${() => this.refresh()} ?disabled=${this.busy}><ha-icon aria-hidden="true" icon="mdi:refresh"></ha-icon></button>` : nothing}
      </header>` : html`<header><h2>${title}</h2><button @click=${() => this.refresh()} ?disabled=${this.busy}>${t.refresh}</button></header>`}
      ${this.loadError ? html`<div class="error" role="alert">${this.loadError}</div>` : !this.ready ? html`<div role="status">${t.loading}</div>` : nothing}
      ${this.actionError ? html`<div class="error" role="alert">${this.actionError}</div>` : nothing}
      ${compact ? html`${this.renderTimers(timers, disabled)}${this.editorOpen ? this.renderForm(devices, timers, disabled) : nothing}` : html`${this.renderForm(devices, timers, disabled)}${this.renderTimers(timers, disabled)}`}
    </ha-card>`;
  }
}

// A fixed-entity tile uses the same manager, authorization and service calls.
class DeviceTimerEntityCard extends DeviceTimerCard {
  setConfig(config: Config) {
    if (typeof config.entity !== 'string' || !isDevice(config.entity)) throw new Error('entity is required and must be a light or switch');
    super.setConfig({ ...config, compact: true });
  }
}

if (!customElements.get('device-timer-card')) customElements.define('device-timer-card', DeviceTimerCard);
if (!customElements.get('device-timer-entity-card')) customElements.define('device-timer-entity-card', DeviceTimerEntityCard);
