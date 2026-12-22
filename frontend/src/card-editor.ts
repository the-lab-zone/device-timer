import { LitElement, css, html, nothing } from 'lit';
import { deviceIds, parsePresets, validateConfig, DEFAULT_PRESETS, DEFAULT_EXTEND_PRESETS, DEFAULT_MINUTES, DEFAULT_ACTION, type Config, type Hass } from './config.ts';
import { validMinutes, MAX_MINUTES } from './utils.ts';

const en = {
  scope: 'Devices', all: 'All lights and switches', list: 'Selected devices', fixed: 'Fixed device',
  entity: 'Device', select: 'Choose a light or switch', title: 'Custom title', compact: 'Compact card',
  history: 'Show history', notify: 'Notify result by default', toggle: 'Show power control', minutes: 'Default duration (minutes)', action: 'Default action',
  on: 'Turn on', off: 'Turn off', presets: 'Start presets (minutes)', extend: 'Extension presets (minutes)',
  help: 'Comma-separated numbers. Leave empty to hide preset buttons.',
  invalid: 'Enter up to 8 unique whole numbers from 1 to 10080.',
  invalidDuration: 'Enter a whole number from 1 to 10080.',
  noDevices: 'No lights or switches found.', filter: 'Filter devices',
  restricted: 'Only the selected devices are shown. Select none to show no devices.',
  invalidConfig: 'Check the device and card settings.',
};
const pt: typeof en = {
  scope: 'Dispositivos', all: 'Todas as luzes e interruptores', list: 'Dispositivos selecionados', fixed: 'Dispositivo fixo',
  entity: 'Dispositivo', select: 'Selecione uma luz ou interruptor', title: 'Título personalizado', compact: 'Card compacto',
  history: 'Mostrar histórico', notify: 'Notificar resultado por padrão', toggle: 'Mostrar controle de energia', minutes: 'Duração padrão (minutos)', action: 'Ação padrão',
  on: 'Ligar', off: 'Desligar', presets: 'Tempos rápidos (minutos)', extend: 'Tempos de extensão (minutos)',
  help: 'Números separados por vírgula. Deixe vazio para ocultar os botões.',
  invalid: 'Informe até 8 números inteiros, únicos, de 1 a 10080.',
  invalidDuration: 'Informe um número inteiro de 1 a 10080.',
  noDevices: 'Nenhuma luz ou interruptor encontrado.', filter: 'Filtrar dispositivos',
  restricted: 'Somente os dispositivos selecionados são exibidos. Sem seleção, nenhum é exibido.',
  invalidConfig: 'Confira o dispositivo e a configuração do card.',
};
type Scope = 'all' | 'list' | 'fixed';

class DeviceTimerCardEditor extends LitElement {
  static properties = {
    hass: { attribute: false }, fixed: { state: true }, config: { state: true },
    error: { state: true }, search: { state: true },
  };
  declare hass?: Hass;
  declare fixed: boolean;
  declare config: Config;
  declare error: string;
  declare search: string;
  constructor() {
    super(); this.fixed = false; this.config = {}; this.error = ''; this.search = '';
  }
  static styles = css`
    :host { display: block; color: var(--primary-text-color); }
    .form { display: grid; gap: 16px; }
    label { display: grid; gap: 6px; min-width: 0; font-weight: 500; }
    input:not([type=checkbox]), select { width: 100%; box-sizing: border-box; min-height: 44px; padding: 8px 10px; font: inherit; color: var(--primary-text-color); background: var(--card-background-color); border: 1px solid var(--divider-color, #888); border-radius: 8px; }
    .check { display: flex; align-items: center; gap: 10px; min-height: 44px; }
    input[type=checkbox] { width: 20px; height: 20px; accent-color: var(--primary-color); }
    .fields { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); }
    .choices { display: grid; gap: 4px; max-height: 220px; overflow: auto; border: 1px solid var(--divider-color, #888); border-radius: 8px; padding: 8px; }
    .choice-text { overflow-wrap: anywhere; min-width: 0; }
    small { color: var(--secondary-text-color); font-weight: 400; }
    .error { color: var(--error-color, #d32f2f); }
    input:focus-visible, select:focus-visible { outline: 2px solid var(--primary-color); }
  `;
  setConfig(config: Config) { this.config = { ...config }; this.error = ''; }
  private get t() { return this.hass?.language?.toLowerCase().startsWith('pt') ? pt : en; }
  private get isFixed() { return this.fixed || this.config.type === 'custom:device-timer-entity-card'; }
  private get scope(): Scope { return this.isFixed || this.config.entity !== undefined ? 'fixed' : this.config.entities !== undefined ? 'list' : 'all'; }
  private get devices() {
    return deviceIds(this.hass, [...(this.config.entities ?? []), ...(this.config.entity ? [this.config.entity] : [])]);
  }
  private name(entity: string) { return this.hass?.states[entity]?.attributes.friendly_name || entity; }
  private emit(config: Config) {
    try {
      const next = validateConfig(config, this.isFixed);
      // Preserve legacy scope intersections and unknown Lovelace properties
      // unless the user explicitly changes the scope.
      this.config = next; this.error = '';
      this.dispatchEvent(new CustomEvent('config-changed', { detail: { config: next }, bubbles: true, composed: true }));
    } catch {
      this.error = this.t.invalidConfig;
    }
  }
  private setScope(scope: Scope) {
    const next = { ...this.config };
    delete next.entity; delete next.entities;
    if (scope !== 'fixed') delete next.show_toggle;
    if (scope === 'fixed') {
      if (!this.devices.length) { this.error = this.t.noDevices; this.requestUpdate(); return; }
      next.entity = this.devices[0];
    } else if (scope === 'list') {
      next.entities = [];
    }
    this.emit(next);
  }
  private setEntity(entity: string) {
    if (!entity) return;
    const next = { ...this.config, entity };
    delete next.entities;
    this.emit(next);
  }
  private setSelected(entity: string, selected: boolean) {
    const ids = new Set(this.config.entities ?? []);
    if (selected) ids.add(entity); else ids.delete(entity);
    this.emit({ ...this.config, entities: [...ids] });
  }
  private setMinutes(value: string) {
    if (!value.trim() || !validMinutes(Number(value))) { this.error = this.t.invalidDuration; return; }
    this.emit({ ...this.config, default_minutes: Number(value) });
  }
  private setPresets(key: 'presets' | 'extend_presets', value: string) {
    const presets = parsePresets(value);
    if (!presets) { this.error = this.t.invalid; return; }
    this.emit({ ...this.config, [key]: presets });
  }
  protected render() {
    const t = this.t;
    const scope = this.scope;
    const devices = this.devices;
    const selected = this.config.entities ?? [];
    const query = this.search.trim().toLocaleLowerCase();
    const shown = devices.filter(id => !query || (this.name(id) + ' ' + id).toLocaleLowerCase().includes(query));
    return html`<div class="form">
      ${!this.isFixed ? html`<label>${t.scope}<select .value=${scope} @change=${(e: Event) => this.setScope((e.target as HTMLSelectElement).value as Scope)}>
        <option value="all" ?selected=${scope === 'all'}>${t.all}</option><option value="list" ?selected=${scope === 'list'}>${t.list}</option><option value="fixed" ?selected=${scope === 'fixed'}>${t.fixed}</option>
      </select></label>` : nothing}
      ${scope === 'fixed' ? html`<label>${t.entity}<select class="entity-select" @change=${(e: Event) => this.setEntity((e.target as HTMLSelectElement).value)}>
        <option value="" ?selected=${!this.config.entity} disabled>${t.select}</option>${devices.map(id => html`<option value=${id} ?selected=${this.config.entity === id}>${this.name(id)} (${id})</option>`)}
      </select></label>` : nothing}
      ${scope === 'list' ? html`<label>${t.filter}<input type="search" .value=${this.search} @input=${(e: Event) => { this.search = (e.target as HTMLInputElement).value; }}></label>
        <small>${t.restricted}</small><div class="choices">${shown.map(id => html`<label class="check"><input type="checkbox" .checked=${selected.includes(id)} @change=${(e: Event) => this.setSelected(id, (e.target as HTMLInputElement).checked)}><span class="choice-text">${this.name(id)} <small>${id}</small></span></label>`)}</div>` : nothing}
      <label>${t.title}<input class="card-title" type="text" .value=${this.config.title ?? ''} @change=${(e: Event) => {
        const title = (e.target as HTMLInputElement).value.trim();
        const next = { ...this.config }; if (title) next.title = title; else delete next.title; this.emit(next);
      }}></label>
      ${!this.isFixed ? html`<label class="check"><input type="checkbox" class="compact-option" .checked=${!!this.config.compact} @change=${(e: Event) => this.emit({ ...this.config, compact: (e.target as HTMLInputElement).checked })}>${t.compact}</label>` : nothing}
      ${scope === 'fixed' ? html`<label class="check"><input type="checkbox" class="toggle-option" .checked=${!!this.config.show_toggle} @change=${(e: Event) => this.emit({ ...this.config, show_toggle: (e.target as HTMLInputElement).checked })}>${t.toggle}</label>` : nothing}
      <label class="check"><input type="checkbox" class="history-option" .checked=${this.config.show_history ?? scope !== 'fixed'} @change=${(e: Event) => this.emit({ ...this.config, show_history: (e.target as HTMLInputElement).checked })}>${t.history}</label>
      <label class="check"><input type="checkbox" class="notify-option" .checked=${!!this.config.notify_on_completion} @change=${(e: Event) => this.emit({ ...this.config, notify_on_completion: (e.target as HTMLInputElement).checked })}>${t.notify}</label>
      <div class="fields">
        <label>${t.action}<select class="default-action" @change=${(e: Event) => this.emit({ ...this.config, default_action: (e.target as HTMLSelectElement).value as Config['default_action'] })}>
          <option value="turn_off" ?selected=${(this.config.default_action ?? DEFAULT_ACTION) === 'turn_off'}>${t.off}</option><option value="turn_on" ?selected=${this.config.default_action === 'turn_on'}>${t.on}</option>
        </select></label>
        <label>${t.minutes}<input class="default-minutes" type="number" min="1" max=${MAX_MINUTES} step="1" .value=${String(this.config.default_minutes ?? DEFAULT_MINUTES)} @change=${(e: Event) => this.setMinutes((e.target as HTMLInputElement).value)}></label>
      </div>
      <label>${t.presets}<input class="start-presets" type="text" .value=${(this.config.presets ?? DEFAULT_PRESETS).join(', ')} @change=${(e: Event) => this.setPresets('presets', (e.target as HTMLInputElement).value)}><small>${t.help}</small></label>
      <label>${t.extend}<input class="extension-presets" type="text" .value=${(this.config.extend_presets ?? DEFAULT_EXTEND_PRESETS).join(', ')} @change=${(e: Event) => this.setPresets('extend_presets', (e.target as HTMLInputElement).value)}></label>
      ${this.error ? html`<div class="error" role="alert">${this.error}</div>` : nothing}
    </div>`;
  }
}

if (!customElements.get('device-timer-card-editor')) customElements.define('device-timer-card-editor', DeviceTimerCardEditor);
