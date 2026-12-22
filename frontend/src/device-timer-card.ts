import { LitElement, css, html, nothing } from 'lit';
import { isDevice, remaining, validMinutes, MAX_MINUTES, ACTION_TIMEOUT_MS, RequestTimeout, withTimeout } from './utils.ts';
import { allowed, deviceIds, validateConfig, DEFAULT_MINUTES, DEFAULT_ACTION, DEFAULT_PRESETS, DEFAULT_EXTEND_PRESETS, type Hass, type Config, type Timer } from './config.ts';
import { getTimerStore, sessionKey, sessionUser, type Snapshot, type TimerStore } from './timer-store.ts';
import './card-editor.ts';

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
  powerError: 'Device action failed.', powerUncertain: 'No confirmation received. Check the device state before trying again.',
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
  powerError: 'A ação do dispositivo falhou.', powerUncertain: 'Não foi recebida confirmação. Confira o estado do dispositivo antes de tentar novamente.',
  timeout: 'A solicitação excedeu o tempo limite.', uncertain: 'Não foi recebida confirmação da ação. Confira os timers ativos antes de tentar novamente.',
};

class DeviceTimerCard extends LitElement {
  static properties = { hass: { attribute: false }, config: { state: true }, selected: { state: true },
    action: { state: true }, minutes: { state: true }, timers: { state: true }, busy: { state: true },
    loadError: { state: true }, actionError: { state: true }, ready: { state: true }, now: { state: true }, editorOpen: { state: true },
    locked: { state: true }, toggleBusy: { state: true }, toggleError: { state: true } };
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
  declare locked: ReadonlySet<string>;
  declare toggleBusy: boolean;
  declare toggleError: string;
  private store?: TimerStore;
  private detachStore?: () => void;
  private loadedKey?: object;
  private loadedUser?: string;
  private configured = false;
  private toggleGeneration = 0;
  private pendingStart?: { entity: string; action: Timer['action']; previousRevision?: string };

  constructor() {
    super(); this.config = {}; this.selected = ''; this.action = DEFAULT_ACTION; this.minutes = DEFAULT_MINUTES;
    this.timers = []; this.busy = false; this.loadError = ''; this.actionError = ''; this.ready = false; this.now = Date.now(); this.editorOpen = false;
    this.locked = new Set(); this.toggleBusy = false; this.toggleError = '';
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
    .power-toggle { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; min-width: 44px; min-height: 44px; }
    .power-toggle[aria-pressed="true"] { color: var(--state-active-color, var(--primary-color)); border-color: currentColor; }
    .power-toggle ha-icon { --mdc-icon-size: 24px; }
    .card-controls { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  `;
  static getConfigElement() { return document.createElement('device-timer-card-editor'); }
  static getStubConfig(_hass?: Hass, _entities: string[] = [], _fallback: string[] = []): Config { return { compact: true }; }
  setConfig(config: Config) {
    const next = validateConfig(config);
    const previous = this.config;
    const scopeChanged = !this.configured || previous.entity !== next.entity ||
      JSON.stringify(previous.entities) !== JSON.stringify(next.entities);
    if (scopeChanged) {
      this.selected = next.entity ?? '';
      this.editorOpen = false;
      this.toggleGeneration++;
      this.toggleBusy = false; this.toggleError = '';
    } else if (!allowed(next, this.selected)) {
      this.selected = next.entity ?? '';
    }
    if (scopeChanged || previous.default_minutes !== next.default_minutes) this.minutes = next.default_minutes ?? DEFAULT_MINUTES;
    if (scopeChanged || previous.default_action !== next.default_action) this.action = next.default_action ?? DEFAULT_ACTION;
    this.config = next; this.configured = true;
  }
  getCardSize() { return this.config.compact ? 2 : 5; }
  connectedCallback() {
    super.connectedCallback();
    this.syncConnection();
  }
  disconnectedCallback() {
    this.releaseStore();
    super.disconnectedCallback();
  }
  protected updated() { this.syncConnection(); }
  private releaseStore() {
    this.detachStore?.(); this.detachStore = undefined; this.store = undefined;
    this.loadedKey = undefined; this.loadedUser = undefined;
    this.timers = []; this.ready = false; this.loadError = ''; this.actionError = '';
    this.locked = new Set(); this.busy = false; this.pendingStart = undefined;
    this.toggleGeneration++; this.toggleBusy = false; this.toggleError = '';
  }
  private syncConnection() {
    if (!this.isConnected) return;
    const hass = this.hass;
    if (!hass?.user?.is_admin) { if (this.store) this.releaseStore(); return; }
    const key = sessionKey(hass);
    const user = sessionUser(hass);
    if (this.store && this.loadedKey === key && this.loadedUser === user) {
      this.store.updateHass(hass);
      return;
    }
    this.releaseStore();
    this.loadedKey = key; this.loadedUser = user;
    this.store = getTimerStore(hass);
    this.detachStore = this.store.attach(snapshot => this.receive(snapshot));
  }
  private receive(snapshot: Snapshot) {
    this.timers = snapshot.timers; this.ready = snapshot.ready; this.now = snapshot.now;
    this.locked = snapshot.locked;
    const error = snapshot.error;
    this.loadError = error ? `${this.t.failed} ${error instanceof RequestTimeout ? this.t.timeout : this.describe(error)}` : '';
    // A newly revised authoritative timer closes the pending editor even before
    // the mutation response. It does not establish which actor created it.
    const pending = this.pendingStart;
    if (pending && this.timers.some(timer => timer.entity_id === pending.entity &&
        timer.action === pending.action && timer.revision !== pending.previousRevision)) this.editorOpen = false;
  }
  private get t() { return this.hass?.language?.toLowerCase().startsWith('pt') ? pt : en; }
  private refresh() { return this.store?.refresh() ?? Promise.resolve(); }
  private describe(error: unknown) { return error && typeof error === 'object' && 'message' in error ? String(error.message) : ''; }
  private async mutate(service: 'start' | 'extend' | 'cancel', data: { entity_id: string } & Record<string, unknown>) {
    const store = this.store;
    if (!this.hass?.user?.is_admin || !store || this.busy || !this.ready || this.locked.has(data.entity_id) || !this.allowed(data.entity_id)) return false;
    this.busy = true; this.actionError = '';
    try {
      return await store.mutate(service, data, () => {
        if (this.store === store && service === 'start') this.editorOpen = false;
      });
    } catch (err) {
      if (this.store === store) this.actionError = err instanceof RequestTimeout ? this.t.uncertain : `${this.t.error} ${this.describe(err)}`;
      return false;
    } finally {
      if (this.store === store) this.busy = false;
    }
  }
  private allowed(entity: string) { return allowed(this.config, entity); }
  private get canToggle() {
    const entity = this.config.entity;
    const state = entity && this.hass?.states[entity]?.state;
    return !!(this.hass?.user?.is_admin && this.config.show_toggle && entity && this.allowed(entity) &&
      (state === 'on' || state === 'off') && !this.toggleBusy);
  }
  private async toggleDevice() {
    const hass = this.hass;
    const entity = this.config.entity;
    if (!hass || !entity || !this.canToggle) return;
    const generation = ++this.toggleGeneration;
    this.toggleBusy = true; this.toggleError = '';
    const action = hass.states[entity].state === 'on' ? 'turn_off' : 'turn_on';
    try {
      // This is a separate, explicitly requested device action. It must not
      // change the timer registry or bypass normal HA device authorization.
      await withTimeout(hass.callWS({ type: 'call_service', domain: entity.split('.')[0], service: action,
        service_data: { entity_id: entity } }), ACTION_TIMEOUT_MS);
    } catch (error) {
      if (generation === this.toggleGeneration) this.toggleError = error instanceof RequestTimeout ? this.t.powerUncertain : `${this.t.powerError} ${this.describe(error)}`;
    } finally {
      if (generation === this.toggleGeneration) this.toggleBusy = false;
    }
  }
  private renderToggle() {
    if (!this.config.show_toggle || !this.config.entity) return nothing;
    const on = this.hass?.states[this.config.entity]?.state === 'on';
    const label = on ? this.t.off : this.t.on;
    return html`<button class="power-toggle" type="button" aria-label=${label} title=${label}
      aria-pressed=${on ? 'true' : 'false'} ?disabled=${!this.canToggle} @click=${this.toggleDevice}>
      <ha-icon aria-hidden="true" icon="mdi:power"></ha-icon>
    </button>`;
  }
  private name(entity: string) { return this.hass?.states[entity]?.attributes.friendly_name || entity; }
  private available(entity: string) { const state = this.hass?.states[entity]?.state; return Boolean(state && state !== 'unavailable' && state !== 'unknown'); }
  private async start(event: Event) {
    event.preventDefault();
    if (this.busy || !this.ready || this.locked.has(this.selected)) return;
    const entity = this.selected;
    if (!this.allowed(entity) || !this.available(entity) || !validMinutes(this.minutes)) { this.actionError = this.t.invalid; return; }
    const existing = this.timers.find(timer => timer.entity_id === entity);
    const replace = !!existing;
    if (replace && !window.confirm(this.t.replaceConfirm)) return;
    const pending = { entity, action: this.action, previousRevision: existing?.revision };
    this.pendingStart = pending;
    try { await this.mutate('start', { entity_id: entity, action: this.action, duration_seconds: this.minutes * 60, replace }); }
    finally { if (this.pendingStart === pending) this.pendingStart = undefined; }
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
      <div class="fields"><label>${t.action}<select .value=${this.action} @change=${(e: Event) => { this.action = (e.target as HTMLSelectElement).value as Timer['action']; }} ?disabled=${disabled}><option value="turn_off" ?selected=${this.action === 'turn_off'}>${t.off}</option><option value="turn_on" ?selected=${this.action === 'turn_on'}>${t.on}</option></select></label>
        <label>${t.minutes}<input type="number" min="1" max=${MAX_MINUTES} step="1" .value=${String(this.minutes)} @input=${(e: Event) => { this.minutes = Number((e.target as HTMLInputElement).value); }} ?disabled=${disabled} required></label></div>
      <div class=${this.config.compact ? 'presets' : 'actions'}>${(this.config.presets ?? DEFAULT_PRESETS).map(m => html`<button type="button" aria-pressed=${this.minutes === m ? 'true' : 'false'} @click=${() => { this.minutes = m; }} ?disabled=${disabled}>${m} min</button>`)}</div>
      <div class="editor-controls">
        ${this.config.compact ? html`<button type="button" @click=${() => { this.editorOpen = false; }} ?disabled=${this.busy}>${t.close}</button>` : nothing}
        <button class="primary" type="submit" ?disabled=${disabled || this.locked.has(this.selected) || !this.selected || !this.available(this.selected) || !validMinutes(this.minutes)}>${replacing ? t.replace : t.start}</button>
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
        <div class="actions">${(this.config.extend_presets ?? DEFAULT_EXTEND_PRESETS).map(m => html`<button type="button" ?disabled=${disabled || this.locked.has(timer.entity_id) || Date.parse(timer.execute_at) <= this.now} @click=${() => this.mutate('extend', { entity_id: timer.entity_id, duration_seconds: m * 60 })}>+${m} min</button>`)}<button class="danger" ?disabled=${disabled || this.locked.has(timer.entity_id)} @click=${() => this.cancel(timer)}>${t.cancel}</button></div>
        ${Date.parse(timer.execute_at) <= this.now ? html`<span class="secondary">${t.expired}</span>` : nothing}
      </div>`)}
    </section>`;
  }
  protected render() {
    const t = this.t;
    if (!this.hass) return nothing;
    if (!this.hass.user?.is_admin) return html`<ha-card><p>${t.admin}</p></ha-card>`;
    const devices = this.config.entity || (this.config.compact && !this.editorOpen) ? [] :
      Object.keys(this.hass.states).filter(e => this.allowed(e) && this.available(e)).sort((a, b) => this.name(a).localeCompare(this.name(b)));
    const timers = this.timers.filter(timer => this.allowed(timer.entity_id));
    const disabled = this.busy || !this.ready;
    const title = this.config.title ?? (this.config.entity ? this.name(this.config.entity) : t.title);
    const compact = this.config.compact;
    const trigger = this.config.entity && timers.length ? t.replace : t.newTimer;
    return html`<ha-card class=${compact ? 'compact' : ''}>
      ${compact ? html`<header>
        <div class="compact-heading"><ha-icon aria-hidden="true" class=${this.status === t.stateOn ? 'on' : ''} icon=${this.config.entity?.startsWith('light.') ? 'mdi:lightbulb-outline' : this.config.entity ? 'mdi:power-socket' : 'mdi:timer-outline'}></ha-icon>
          <div><h2>${title}</h2>${this.config.entity ? html`<div class="secondary">${this.status}</div>` : nothing}</div></div>
        <div class="card-controls">${this.renderToggle()}<button class="timer-trigger" type="button" aria-label=${trigger} title=${trigger} aria-expanded=${this.editorOpen ? 'true' : 'false'} @click=${() => { this.editorOpen = !this.editorOpen; }} ?disabled=${disabled || (!!this.config.entity && (!this.available(this.config.entity) || this.locked.has(this.config.entity)))}><ha-icon aria-hidden="true" icon="mdi:timer-outline"></ha-icon>${this.config.entity ? nothing : trigger}</button>
        ${!this.config.entity || this.loadError ? html`<button class="refresh-icon" type="button" aria-label=${t.refresh} title=${t.refresh} @click=${() => this.refresh()} ?disabled=${this.busy}><ha-icon aria-hidden="true" icon="mdi:refresh"></ha-icon></button>` : nothing}</div>
      </header>` : html`<header><h2>${title}</h2><div class="card-controls">${this.renderToggle()}<button @click=${() => this.refresh()} ?disabled=${this.busy}>${t.refresh}</button></div></header>`}
      ${this.loadError ? html`<div class="error" role="alert">${this.loadError}</div>` : !this.ready ? html`<div role="status">${t.loading}</div>` : nothing}
      ${this.actionError ? html`<div class="error" role="alert">${this.actionError}</div>` : nothing}
      ${this.toggleError ? html`<div class="error" role="alert">${this.toggleError}</div>` : nothing}
      ${compact ? html`${this.renderTimers(timers, disabled)}${this.editorOpen ? this.renderForm(devices, timers, disabled) : nothing}` : html`${this.renderForm(devices, timers, disabled)}${this.renderTimers(timers, disabled)}`}
    </ha-card>`;
  }
}

// A fixed-entity tile uses the same manager, authorization and service calls.
class DeviceTimerEntityCard extends DeviceTimerCard {
  static getConfigElement() {
    const editor = document.createElement('device-timer-card-editor') as HTMLElement & { fixed: boolean };
    editor.fixed = true;
    return editor;
  }
  static getStubConfig(hass?: Hass, entities: string[] = [], fallback: string[] = []): Config {
    return { entity: [...entities, ...fallback].find(isDevice) ?? deviceIds(hass)[0] ?? '', show_toggle: true };
  }
  setConfig(config: Config) { super.setConfig(validateConfig(config, true)); }
}

if (!customElements.get('device-timer-card')) customElements.define('device-timer-card', DeviceTimerCard);
if (!customElements.get('device-timer-entity-card')) customElements.define('device-timer-entity-card', DeviceTimerEntityCard);
if (typeof window !== 'undefined') {
  const root = window as Window & { customCards?: { type: string; name: string; description: string; preview: boolean; documentationURL: string }[] };
  root.customCards ??= [];
  for (const card of [
    { type: 'device-timer-card', name: 'Device Timer', description: 'Manage one-shot timers for your lights and switches.' },
    { type: 'device-timer-entity-card', name: 'Device Timer Entity', description: 'Device control and one-shot timer for a fixed light or switch.' },
  ]) {
    if (!root.customCards.some(entry => entry.type === card.type)) root.customCards.push({
      ...card, preview: false, documentationURL: 'https://github.com/the-lab-zone/device-timer#dashboard',
    });
  }
}
