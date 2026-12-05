// Tests the UPnP port opener against a fake router (no real network needed).
//   node test/upnp.js

import http from 'node:http';
import assert from 'node:assert/strict';
import { openPort, parseSsdpLocation, parseDescription, isPrivateAddress } from '../net/upnp.js';

const SERVICE = 'urn:schemas-upnp-org:service:WANIPConnection:1';

function fakeRouter({ externalIp = '203.0.113.45', onlyPermanent = false, takenBy = null } = {}) {
  const maps = new Map();
  const calls = [];
  const fault = (res, code, desc) => {
    res.writeHead(500, { 'Content-Type': 'text/xml' });
    res.end(`<s:Envelope><s:Body><s:Fault><detail><UPnPError><errorCode>${code}</errorCode><errorDescription>${desc}</errorDescription></UPnPError></detail></s:Fault></s:Body></s:Envelope>`);
  };
  const srv = http.createServer((req, res) => {
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/xml' });
      return res.end(`<?xml version="1.0"?><root><device><deviceList><device><serviceList>
        <service><serviceType>urn:schemas-upnp-org:service:Layer3Forwarding:1</serviceType><controlURL>/l3f</controlURL></service>
        <service><serviceType>${SERVICE}</serviceType><controlURL>/ctl/IPConn</controlURL></service>
        </serviceList></device></deviceList></device></root>`);
    }
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const action = /#(\w+)"/.exec(req.headers.soapaction)[1];
      const arg = (n) => (new RegExp(`<${n}>([^<]*)</${n}>`).exec(body) || [])[1];
      calls.push({ action, lease: arg('NewLeaseDuration') });
      const ok = (inner = '') => {
        res.writeHead(200, { 'Content-Type': 'text/xml' });
        res.end(`<s:Envelope><s:Body><u:${action}Response xmlns:u="${SERVICE}">${inner}</u:${action}Response></s:Body></s:Envelope>`);
      };
      const port = arg('NewExternalPort');
      if (action === 'AddPortMapping') {
        if (onlyPermanent && arg('NewLeaseDuration') !== '0') return fault(res, 725, 'OnlyPermanentLeasesSupported');
        if (takenBy) return fault(res, 718, 'ConflictInMappingEntry');
        maps.set(port, arg('NewInternalClient'));
        return ok();
      }
      if (action === 'GetSpecificPortMappingEntry') return takenBy ? ok(`<NewInternalClient>${takenBy}</NewInternalClient>`) : fault(res, 714, 'NoSuchEntryInArray');
      if (action === 'DeletePortMapping') {
        maps.delete(port);
        return ok();
      }
      if (action === 'GetExternalIPAddress') return ok(`<NewExternalIPAddress>${externalIp}</NewExternalIPAddress>`);
      fault(res, 401, 'Invalid Action');
    });
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ srv, maps, calls, url: `http://127.0.0.1:${srv.address().port}/rootDesc.xml` })));
}

// Pure helpers
assert.equal(parseSsdpLocation('HTTP/1.1 200 OK\r\nCACHE-CONTROL: max-age=120\r\nLocation: http://192.168.1.1:5000/rootDesc.xml\r\n\r\n'), 'http://192.168.1.1:5000/rootDesc.xml');
assert.equal(parseSsdpLocation('HTTP/1.1 200 OK\r\n\r\n'), null);
assert.deepEqual(parseDescription(`<service><serviceType>${SERVICE}</serviceType><controlURL>/ctl</controlURL></service>`, 'http://192.168.1.1:5000/d.xml'), { serviceType: SERVICE, controlUrl: 'http://192.168.1.1:5000/ctl' });
for (const ip of ['10.1.2.3', '192.168.1.6', '172.20.0.1', '100.72.1.1', '0.0.0.0', '', 'junk']) assert.ok(isPrivateAddress(ip), ip);
for (const ip of ['203.0.113.45', '8.8.8.8', '172.32.0.1', '100.128.0.1']) assert.ok(!isPrivateAddress(ip), ip);

// 1. Normal router: opens, reports the public link, closes again.
{
  const r = await fakeRouter();
  const res = await openPort(3000, { location: r.url });
  assert.equal(res.ok, true, res.reason);
  assert.equal(res.url, 'http://203.0.113.45:3000');
  assert.equal(r.maps.get('3000'), '127.0.0.1');
  await res.close();
  assert.equal(r.maps.size, 0);
  r.srv.close();
}
// 2. Router that only accepts permanent mappings.
{
  const r = await fakeRouter({ onlyPermanent: true });
  const res = await openPort(3000, { location: r.url });
  assert.equal(res.ok, true, res.reason);
  assert.deepEqual(r.calls.filter((c) => c.action === 'AddPortMapping').map((c) => c.lease), ['3600', '0']);
  await res.close();
  r.srv.close();
}
// 3. Shared address from the provider (CGNAT): reported, and the port is closed again.
{
  const r = await fakeRouter({ externalIp: '100.70.12.9' });
  const res = await openPort(3000, { location: r.url });
  assert.equal(res.ok, false);
  assert.match(res.hint, /shares one address/);
  assert.equal(r.maps.size, 0);
  r.srv.close();
}
// 4. Port already forwarded to another device.
{
  const r = await fakeRouter({ takenBy: '192.168.1.50' });
  const res = await openPort(3000, { location: r.url });
  assert.equal(res.ok, false);
  assert.match(res.reason, /another device \(192\.168\.1\.50\)/);
  r.srv.close();
}
// 4b. Port already forwarded to us (left over from last time): fine.
{
  const r = await fakeRouter({ takenBy: '127.0.0.1' });
  const res = await openPort(3000, { location: r.url });
  assert.equal(res.ok, true, res.reason);
  r.srv.close();
}
// 5. No router reachable.
{
  const res = await openPort(3000, { location: 'http://127.0.0.1:9/none.xml' });
  assert.equal(res.ok, false);
  assert.match(res.hint, /UPnP/);
}
console.log('✔ UPnP port opener: all cases pass');
