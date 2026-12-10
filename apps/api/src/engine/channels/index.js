// Carga los canales de la Mesa de Atencion al arrancar (bootstrap importa este modulo).
// Built-in: simulacion (funcional) + los externos credencial-gated (WABA/IG/Messenger/email).
// Un dir externo opcional (YERP_CHANNELS_DIR) es el drop-in para canales propios del cliente;
// nace inerte (vacio por defecto). Mismo patron que connectors/index.js. ASCII puro.
import { registerChannel, registerChannels } from './registry.js';
import * as simulation from './simulation.channel.js';
import * as email from './email.channel.js';
import * as waba from './whatsapp_waba.channel.js';
import * as telephony from './telephony.channel.js';
import { channels as external } from './_external.channel.js';

registerChannel(simulation.slug, { meta: simulation.meta, send: simulation.send, normalize: simulation.normalize });
registerChannel(email.slug, { meta: email.meta, send: email.send, normalize: email.normalize });
registerChannel(waba.slug, { meta: waba.meta, send: waba.send, normalize: waba.normalize });
registerChannel(telephony.slug, { meta: telephony.meta, send: telephony.send, normalize: telephony.normalize });
registerChannels(external);

export { getChannel, listChannels } from './registry.js';
