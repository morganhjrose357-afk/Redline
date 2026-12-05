// Minimal UPnP port opener (Internet Gateway Device protocol), no dependencies.
// It finds the home router on the local network, asks it to forward a TCP
// port to this computer, and asks it for the public address. It talks only to
// your own router: no outside website or service is involved.

import dgram from 'node:dgram';
import net from 'node:net';

const SSDP_ADDR = '239.255.255.250';
const SSDP_PORT = 1900;
const SEARCH_TARGETS = [
  'urn:schemas-upnp-org:device:InternetGatewayDevice:1',
  'urn:schemas-upnp-org:device:InternetGatewayDevice:2',
  'urn:schemas-upnp-org:service:WANIPConnection:1',
  'urn:schemas-upnp-org:service:WANIPConnection:2',
  'urn:schemas-upnp-org:service:WANPPPConnection:1',
];

export class UpnpError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

/** Read the LOCATION header out of one SSDP reply. */
export function parseSsdpLocation(text) {
  const m = /^location:\s*(\S+)\s*$/im.exec(String(text));
  return m ? m[1] : null;
}

/** Send SSDP searches and collect the description URLs that answer. */
export function discover(timeoutMs = 3000) {
  return new Promise((resolve) => {
    const found = new Set();
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const done = () => {
      try {
        sock.close();
      } catch {}
      resolve([...found]);
    };
    sock.on('message', (msg) => {
      const loc = parseSsdpLocation(msg.toString());
      if (loc) found.add(loc);
    });
    sock.on('error', done);
    sock.bind(0, () => {
      for (const st of SEARCH_TARGETS) {
        const req = Buffer.from(
          `M-SEARCH * HTTP/1.1\r\nHOST: ${SSDP_ADDR}:${SSDP_PORT}\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${st}\r\n\r\n`,
        );
        sock.send(req, SSDP_PORT, SSDP_ADDR, () => {});
      }
    });
    setTimeout(done, timeoutMs);
  });
}

const tag = (xml, name) => {
  const m = new RegExp(`<(?:\\w+:)?${name}>([\\s\\S]*?)</(?:\\w+:)?${name}>`, 'i').exec(xml);
  return m ? m[1].trim() : null;
};

/** Find the WAN connection service (and its control URL) in a device description. */
export function parseDescription(xml, location) {
  const base = tag(xml, 'URLBase') || location;
  const services = xml.match(/<(?:\w+:)?service>[\s\S]*?<\/(?:\w+:)?service>/gi) || [];
  for (const s of services) {
    const type = tag(s, 'serviceType');
    const ctrl = tag(s, 'controlURL');
    if (type && ctrl && /WAN(IP|PPP)Connection/i.test(type)) {
      return { serviceType: type, controlUrl: new URL(ctrl, base).href };
    }
  }
  return null;
}

/** Which local address this computer uses to reach the router. */
function localAddressFor(url) {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const s = net.connect({ host: u.hostname, port: Number(u.port) || 80 });
    s.setTimeout(3000, () => {
      s.destroy();
      reject(new UpnpError('The router did not answer.'));
    });
    s.on('connect', () => {
      const a = s.localAddress.replace(/^::ffff:/, '');
      s.destroy();
      resolve(a);
    });
    s.on('error', (e) => reject(new UpnpError(`Could not reach the router: ${e.message}`)));
  });
}

const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function soap(gw, action, args = {}) {
  const body =
    '<?xml version="1.0"?>\r\n' +
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
    `<s:Body><u:${action} xmlns:u="${gw.serviceType}">` +
    Object.entries(args)
      .map(([k, v]) => `<${k}>${esc(v)}</${k}>`)
      .join('') +
    `</u:${action}></s:Body></s:Envelope>`;
  let res;
  try {
    res = await fetch(gw.controlUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `"${gw.serviceType}#${action}"` },
      body,
      signal: AbortSignal.timeout(5000),
    });
  } catch (e) {
    throw new UpnpError(`The router did not answer (${e.message}).`);
  }
  const text = await res.text();
  if (!res.ok) {
    const code = Number(tag(text, 'errorCode')) || res.status;
    throw new UpnpError(tag(text, 'errorDescription') || `Router said HTTP ${res.status}`, code);
  }
  return text;
}

/** True for addresses that can't be reached from the internet. */
export function isPrivateAddress(ip) {
  const p = String(ip).split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = p;
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** Connect to a gateway given its description URL. */
export async function gatewayAt(location) {
  let xml;
  try {
    const res = await fetch(location, { signal: AbortSignal.timeout(4000) });
    xml = await res.text();
  } catch (e) {
    throw new UpnpError(`Could not read the router's details (${e.message}).`);
  }
  const gw = parseDescription(xml, location);
  if (!gw) throw new UpnpError('This device does not offer port forwarding.');
  gw.localAddress = await localAddressFor(gw.controlUrl);
  return gw;
}

/** Find the router on this network. */
export async function findGateway(timeoutMs) {
  const locations = await discover(timeoutMs);
  if (!locations.length) throw new UpnpError('No router answered. UPnP is probably turned off in your router settings.', 'not-found');
  let last;
  for (const loc of locations) {
    try {
      return await gatewayAt(loc);
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

export async function externalAddress(gw) {
  return tag(await soap(gw, 'GetExternalIPAddress'), 'NewExternalIPAddress');
}

async function mappedTo(gw, port) {
  try {
    const xml = await soap(gw, 'GetSpecificPortMappingEntry', { NewRemoteHost: '', NewExternalPort: port, NewProtocol: 'TCP' });
    return tag(xml, 'NewInternalClient');
  } catch {
    return null;
  }
}

/** Forward external TCP `port` to this computer. Returns the lease used (seconds, 0 = until removed). */
export async function addMapping(gw, port, description, lease = 3600) {
  const args = (l) => ({
    NewRemoteHost: '',
    NewExternalPort: port,
    NewProtocol: 'TCP',
    NewInternalPort: port,
    NewInternalClient: gw.localAddress,
    NewEnabled: 1,
    NewPortMappingDescription: description,
    NewLeaseDuration: l,
  });
  try {
    await soap(gw, 'AddPortMapping', args(lease));
    return lease;
  } catch (e) {
    // 725: this router only supports permanent mappings.
    if (e.code === 725 && lease !== 0) {
      await soap(gw, 'AddPortMapping', args(0));
      return 0;
    }
    // 718: the port is already forwarded. Fine if it already points here.
    if (e.code === 718) {
      const to = await mappedTo(gw, port);
      if (to === gw.localAddress) return lease;
      throw new UpnpError(`Port ${port} is already forwarded to another device${to ? ` (${to})` : ''}.`, 718);
    }
    throw e;
  }
}

export async function removeMapping(gw, port) {
  await soap(gw, 'DeletePortMapping', { NewRemoteHost: '', NewExternalPort: port, NewProtocol: 'TCP' });
}

/**
 * Open `port` on the router and keep it open. Returns
 *   { ok: true, url, publicAddress, localAddress, close() }  or
 *   { ok: false, reason, hint }
 */
export async function openPort(port, { description = 'Redline', lease = 3600, location, log = () => {} } = {}) {
  let gw;
  try {
    gw = location ? await gatewayAt(location) : await findGateway();
  } catch (e) {
    return { ok: false, reason: e.message, hint: 'Turn on UPnP in your router settings, or set up port forwarding by hand (see README).' };
  }
  let used;
  try {
    used = await addMapping(gw, port, description, lease);
  } catch (e) {
    const hint =
      e.code === 718
        ? `Another device already uses port ${port}. Start Redline on another port instead (see README).`
        : 'The router refused. Turn on UPnP in your router settings, or set up port forwarding by hand (see README).';
    return { ok: false, reason: e.message, hint };
  }
  let publicAddress = null;
  try {
    publicAddress = await externalAddress(gw);
  } catch {}
  // Renew before the lease runs out (routers drop expired mappings).
  let timer = null;
  if (used > 0) {
    timer = setInterval(() => {
      addMapping(gw, port, description, used).catch((e) => log(`UPnP renew failed: ${e.message}`));
    }, Math.max(60, used / 2) * 1000);
    timer.unref?.();
  }
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    if (timer) clearInterval(timer);
    await removeMapping(gw, port).catch(() => {});
  };
  if (!publicAddress || isPrivateAddress(publicAddress)) {
    await close();
    return {
      ok: false,
      reason: `Your router's internet address is ${publicAddress || 'unknown'}, which is not reachable from the internet.`,
      hint: 'Your internet provider (or a second router) shares one address between customers, so friends cannot connect to you directly. A tunnel or hosting service is needed instead.',
    };
  }
  return { ok: true, publicAddress, localAddress: gw.localAddress, url: `http://${publicAddress}:${port}`, close };
}
