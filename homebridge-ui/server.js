'use strict';

// Small helper that runs inside the Homebridge UI. It lets the settings page
// ask the receiver for its position, because the browser cannot fetch from
// the receiver directly (different origin, and often plain HTTP).

const { HomebridgePluginUiServer, RequestError } = require('@homebridge/plugin-ui-utils');
const { getJson } = require('../src/net');

class UiServer extends HomebridgePluginUiServer {
  constructor() {
    super();
    this.onRequest('/receiver-location', (body) => this.receiverLocation(body));
    this.ready();
  }

  async receiverLocation(body) {
    const base = String((body && body.receiverUrl) || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s]+$/i.test(base)) {
      throw new RequestError('Enter the receiver data URL first.', { status: 400 });
    }
    const url = /\.json(\?|$)/.test(base) ? base.replace(/aircraft\.json.*$/, 'receiver.json') : `${base}/receiver.json`;
    let r;
    try {
      r = await getJson(url, { timeoutMs: 5000 });
    } catch (e) {
      throw new RequestError(`Could not read ${url} (${e.message}).`, { status: 502 });
    }
    if (!Number.isFinite(r.lat) || !Number.isFinite(r.lon)) {
      throw new RequestError('The receiver answered but does not report a position.', { status: 404 });
    }
    return { latitude: r.lat, longitude: r.lon };
  }
}

(() => new UiServer())();
