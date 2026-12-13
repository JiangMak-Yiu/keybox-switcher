/* Keybox 切换器 - 核心层
 * 1) KernelSU / APatch WebUI 的 ksu.exec 桥接
 * 2) 后端 api.sh 调用与解析
 * 3) keybox.xml 的 X.509 自检（证书链 / 私钥匹配 / 有效期 / 根证书 / 吊销）
 * 4) 在线密钥源的下载与解码
 */
(function (global) {
  'use strict';

  var MODDIR = '/data/adb/modules/keybox_switcher';
  var API = MODDIR + '/bin/api.sh';
  // 根管理器注入 ksu 对象的时机不定，统一用函数每次现查，避免缓存成 false
  function hasKsu() {
    return typeof window.ksu !== 'undefined' && window.ksu !== null && typeof window.ksu.exec === 'function';
  }

  var EXEC_MODE = 0; // 0=未探测 1=JSON字符串+回调名(ReSukiSU/SukiSU/Next) 2=对象+函数(旧KernelSU) 3=同步返回
  var execSeq = 0;

  function probeMode() {
    return new Promise(function (resolve) {
      if (EXEC_MODE) { resolve(EXEC_MODE); return; }
      var name = '__ksu_probe_' + Date.now();
      var settled = false;
      function settle(m) {
        if (settled) return;
        settled = true;
        EXEC_MODE = m;
        try { delete window[name]; } catch (e) {}
        resolve(m);
      }
      window[name] = function () { settle(1); };
      var r;
      try {
        r = window.ksu.exec('true', JSON.stringify({ cwd: '/' }), name);
      } catch (e) {
        settle(2);
        return;
      }
      if (typeof r === 'string') { settle(3); return; }
      if (r && typeof r.then === 'function') {
        r.then(function () { settle(1); }, function () { settle(1); });
        return;
      }
      setTimeout(function () { settle(2); }, 2000);
    });
  }

  function exec(cmd, timeout) {
    timeout = timeout || 60000;
    return new Promise(function (resolve, reject) {
      if (!hasKsu()) {
        reject(new Error('当前环境没有 root 接口，请用 KernelSU / ReSukiSU / APatch 的 WebUI 打开本页面'));
        return;
      }
      probeMode().then(function (mode) {
        var settled = false;
        var timer = setTimeout(function () {
          if (!settled) { settled = true; reject(new Error('命令超时：' + cmd.slice(0, 60))); }
        }, timeout);
        function done(o) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(o);
        }
        function bad(e) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(e);
        }

        if (mode === 3) {
          try { done({ errno: 0, stdout: String(window.ksu.exec(cmd) || ''), stderr: '' }); }
          catch (e) { bad(e); }
          return;
        }

        if (mode === 2) {
          try {
            var r2 = window.ksu.exec(cmd, { cwd: '/' }, function (errno, stdout, stderr) {
              if (errno && typeof errno === 'object') { done(errno); return; }
              done({ errno: errno == null ? 0 : errno, stdout: stdout || '', stderr: stderr || '' });
            });
            if (r2 && typeof r2.then === 'function') r2.then(done).catch(bad);
            else if (r2 && typeof r2 === 'object' && 'errno' in r2) done(r2);
          } catch (e) { bad(e); }
          return;
        }

        var name = '__ksu_exec_cb_' + Date.now() + '_' + (execSeq++);
        window[name] = function (errno, stdout, stderr) {
          try { delete window[name]; } catch (e) {}
          if (errno && typeof errno === 'object') { done(errno); return; }
          done({ errno: errno == null ? 0 : errno, stdout: stdout || '', stderr: stderr || '' });
        };
        try {
          var r1 = window.ksu.exec(cmd, JSON.stringify({ cwd: '/' }), name);
          if (r1 && typeof r1.then === 'function') r1.then(done).catch(bad);
          else if (r1 && typeof r1 === 'object' && 'errno' in r1) done(r1);
        } catch (e) {
          try { delete window[name]; } catch (_) {}
          bad(e);
        }
      }).catch(reject);
    });
  }

  function q(s) {
    return "'" + String(s).replace(/'/g, "'\\''") + "'";
  }

  function parseKV(text) {
    var map = {};
    var files = [];
    String(text || '').split('\n').forEach(function (line) {
      if (!line) return;
      var p = line.split('\t');
      if (p[0] === 'f') {
        files.push({ path: p[1], size: parseInt(p[2], 10) || 0, mtime: parseInt(p[3], 10) || 0, hash: p[4] || '-' });
        return;
      }
      if (p.length >= 2) map[p[0]] = p.slice(1).join('\t');
      else map[p[0]] = '';
    });
    map.__files = files;
    return map;
  }

  async function api(sub, args, timeout) {
    var parts = ['sh', q(API), sub];
    (args || []).forEach(function (a) { parts.push(q(a)); });
    var r = await exec(parts.join(' '), timeout);
    var kv = parseKV(r.stdout);
    if (kv.ok === '0') throw new Error(kv.msg || (r.stderr || '操作失败'));
    if (r.errno && r.errno !== 0 && kv.ok !== '1') {
      throw new Error((r.stderr || '').trim() || ('退出码 ' + r.errno));
    }
    return kv;
  }

  /* ---------------- 字节 / DER / X.509 ---------------- */

  function b64ToBytes(b64) {
    var s = atob(String(b64).replace(/[^A-Za-z0-9+/=]/g, ''));
    var u = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u;
  }
  function bytesToB64(u) {
    var s = '';
    for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    return btoa(s);
  }
  function hexOf(u) {
    var s = '';
    for (var i = 0; i < u.length; i++) s += (u[i] < 16 ? '0' : '') + u[i].toString(16);
    return s;
  }
  async function sha256hex(u) {
    var d = await crypto.subtle.digest('SHA-256', u);
    return hexOf(new Uint8Array(d));
  }
  function concat() {
    var total = 0, i;
    for (i = 0; i < arguments.length; i++) total += arguments[i].length;
    var out = new Uint8Array(total), off = 0;
    for (i = 0; i < arguments.length; i++) { out.set(arguments[i], off); off += arguments[i].length; }
    return out;
  }
  function derWrap(tag, body) {
    var len = body.length, hdr;
    if (len < 0x80) hdr = new Uint8Array([tag, len]);
    else if (len < 0x100) hdr = new Uint8Array([tag, 0x81, len]);
    else if (len < 0x10000) hdr = new Uint8Array([tag, 0x82, len >> 8, len & 0xff]);
    else hdr = new Uint8Array([tag, 0x83, len >> 16, (len >> 8) & 0xff, len & 0xff]);
    return concat(hdr, body);
  }
  function tlv(b, off) {
    if (off + 2 > b.length) throw new Error('DER 截断');
    var tag = b[off], p = off + 1, len = b[p++];
    if (len & 0x80) {
      var n = len & 0x7f;
      if (n === 0 || n > 4) throw new Error('DER 长度非法');
      len = 0;
      for (var i = 0; i < n; i++) len = (len << 8) | b[p++];
    }
    if (p + len > b.length) throw new Error('DER 越界');
    return { tag: tag, start: off, headerLen: p - off, len: len, end: p + len, raw: b.subarray(off, p + len), body: b.subarray(p, p + len) };
  }
  function kids(b, node) {
    var out = [], off = node.start + node.headerLen;
    while (off < node.end) {
      var t = tlv(b, off);
      out.push(t);
      off = t.end;
    }
    return out;
  }
  function oidStr(node) {
    var b = node.body, first = b[0], parts = [Math.floor(first / 40), first % 40], v = 0;
    for (var i = 1; i < b.length; i++) {
      v = (v << 7) | (b[i] & 0x7f);
      if (!(b[i] & 0x80)) { parts.push(v); v = 0; }
    }
    return parts.join('.');
  }
  function strOf(node) {
    var s = '';
    for (var i = 0; i < node.body.length; i++) s += String.fromCharCode(node.body[i]);
    try { return decodeURIComponent(escape(s)); } catch (e) { return s; }
  }
  function nameString(b, node) {
    var parts = [];
    function walk(n) {
      var cs;
      try { cs = kids(b, n); } catch (e) { return; }
      for (var i = 0; i < cs.length; i++) {
        var c = cs[i];
        if (c.tag === 0x06) {
          var o = oidStr(c);
          if ((o === '2.5.4.3' || o === '2.5.4.10' || o === '2.5.4.11') && cs[i + 1]) {
            parts.push(strOf(cs[i + 1]));
          }
        }
        if (c.tag === 0x30 || c.tag === 0x31) walk(c);
      }
    }
    walk(node);
    return parts.join(' / ');
  }
  function timeOf(node) {
    var s = '';
    for (var i = 0; i < node.body.length; i++) s += String.fromCharCode(node.body[i]);
    var y, mo, d, h, mi, se;
    if (node.tag === 0x17) {
      y = parseInt(s.slice(0, 2), 10);
      y += y < 50 ? 2000 : 1900;
      mo = s.slice(2, 4); d = s.slice(4, 6); h = s.slice(6, 8); mi = s.slice(8, 10); se = s.slice(10, 12);
    } else if (node.tag === 0x18) {
      y = parseInt(s.slice(0, 4), 10);
      mo = s.slice(4, 6); d = s.slice(6, 8); h = s.slice(8, 10); mi = s.slice(10, 12); se = s.slice(12, 14);
    } else {
      throw new Error('未知的时间编码');
    }
    return new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +se));
  }

  function parseCert(der) {
    var root = tlv(der, 0);
    if (root.tag !== 0x30) throw new Error('不是 X.509 证书');
    var parts = kids(der, root);
    var tbs = parts[0], sigAlgNode = parts[1], sigValNode = parts[2];
    var t = kids(der, tbs), i = 0;
    if (t[i].tag === 0xa0) i++;
    var serialNode = t[i++];
    i++; /* 内层签名算法 */
    var issuerNode = t[i++], validityNode = t[i++], subjectNode = t[i++], spkiNode = t[i++];
    var vk = kids(der, validityNode);
    var spkiKids = kids(der, spkiNode);
    var sigVal = der.subarray(sigValNode.start + sigValNode.headerLen + 1, sigValNode.end);
    return {
      der: der,
      tbs: tbs.raw,
      sigAlgOid: oidStr(kids(der, sigAlgNode)[0]),
      sigValue: sigVal,
      serial: hexOf(der.subarray(serialNode.start + serialNode.headerLen, serialNode.end)).replace(/^0+(?=.)/, '').toUpperCase(),
      issuer: nameString(der, issuerNode),
      subject: nameString(der, subjectNode),
      notBefore: timeOf(vk[0]),
      notAfter: timeOf(vk[1]),
      spkiRaw: spkiNode.raw,
      spkiAlgRaw: spkiKids[0].raw,
      spkiAlgOid: oidStr(kids(der, spkiKids[0])[0])
    };
  }

  function curveOf(spkiAlgRaw) {
    var n = tlv(spkiAlgRaw, 0);
    var cs = kids(spkiAlgRaw, n);
    if (cs.length < 2) return null;
    var oid = oidStr(cs[1]);
    if (oid === '1.2.840.10045.3.1.7') return 'P-256';
    if (oid === '1.3.132.0.34') return 'P-384';
    if (oid === '1.3.132.0.35') return 'P-521';
    return null;
  }
  function curveBytes(curve) { return curve === 'P-256' ? 32 : curve === 'P-384' ? 48 : 66; }

  var SIG_ALGS = {
    '1.2.840.113549.1.1.5': { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-1' },
    '1.2.840.113549.1.1.11': { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    '1.2.840.113549.1.1.12': { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-384' },
    '1.2.840.113549.1.1.13': { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-512' },
    '1.2.840.10045.4.3.2': { name: 'ECDSA', hash: 'SHA-256' },
    '1.2.840.10045.4.3.3': { name: 'ECDSA', hash: 'SHA-384' },
    '1.2.840.10045.4.3.4': { name: 'ECDSA', hash: 'SHA-512' }
  };

  function derSigToRaw(sig, size) {
    var n = tlv(sig, 0);
    var cs = kids(sig, n);
    var out = new Uint8Array(size * 2);
    [cs[0], cs[1]].forEach(function (c, idx) {
      var v = c.body;
      while (v.length > size && v[0] === 0) v = v.subarray(1);
      out.set(v, idx * size + (size - v.length));
    });
    return out;
  }

  async function verifyCert(child, parent) {
    var alg = SIG_ALGS[child.sigAlgOid];
    if (!alg) return null;
    var params, sig = child.sigValue;
    if (alg.name === 'ECDSA') {
      var curve = curveOf(parent.spkiAlgRaw);
      if (!curve) return null;
      params = { name: 'ECDSA', namedCurve: curve };
      sig = derSigToRaw(sig, curveBytes(curve));
    } else {
      params = { name: 'RSASSA-PKCS1-v1_5', hash: alg.hash };
    }
    var key = await crypto.subtle.importKey('spki', parent.spkiRaw, params, false, ['verify']);
    var verifyParams = alg.name === 'ECDSA' ? { name: 'ECDSA', hash: alg.hash } : { name: 'RSASSA-PKCS1-v1_5' };
    return crypto.subtle.verify(verifyParams, key, sig, child.tbs);
  }

  async function keyMatches(privPem, leaf) {
    var der = pemToDer(privPem);
    var root = tlv(der, 0);
    var cs = kids(der, root);
    var pkcs8 = der;
    var isPkcs8 = cs.length >= 3 && cs[0].tag === 0x02 && cs[1].tag === 0x30 && cs[2].tag === 0x04;
    if (!isPkcs8) {
      pkcs8 = derWrap(0x30, concat(new Uint8Array([0x02, 0x01, 0x00]), leaf.spkiAlgRaw, derWrap(0x04, der)));
    }
    var params;
    if (leaf.spkiAlgOid === '1.2.840.113549.1.1.1') {
      params = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    } else if (leaf.spkiAlgOid === '1.2.840.10045.2.1') {
      var curve = curveOf(leaf.spkiAlgRaw);
      if (!curve) return null;
      params = { name: 'ECDSA', namedCurve: curve };
    } else {
      return null;
    }
    var privKey = await crypto.subtle.importKey('pkcs8', pkcs8, params, false, ['sign']);
    var pubKey = await crypto.subtle.importKey('spki', leaf.spkiRaw, params, false, ['verify']);
    var probe = crypto.getRandomValues(new Uint8Array(32));
    var signParams = params.name === 'ECDSA' ? { name: 'ECDSA', hash: 'SHA-256' } : { name: 'RSASSA-PKCS1-v1_5' };
    var sig = await crypto.subtle.sign(signParams, privKey, probe);
    return crypto.subtle.verify(signParams, pubKey, sig, probe);
  }

  function pemToDer(pem) {
    var m = String(pem || '').match(/-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/);
    if (!m) throw new Error('PEM 块无效');
    return b64ToBytes(m[2]);
  }

  var KNOWN_ROOTS = {
    '3ee44512a1af2beb39c889490c60ea3f82e43f5d5a5532f5ab9419f676cd07ec': 'Google（EC 根）',
    '51c104e68bb18517bebb13eec2bd1f6e5a1d564b4c8b42da6e2afe1e364c3eeb': 'Google（RSA 根）',
    '89121c17cc9efd2e1aa570b3f688000387b3a59ac930d6369a513fea27c5186b': 'AOSP（EC 根）',
    '38fefa9481562842a17d1b75da73a5637433b03d8a71c832dfdc41979c21db12': 'AOSP（RSA 根）'
  };

  function rootTypeOf(rootCert, spkiHash) {
    if (KNOWN_ROOTS[spkiHash]) return KNOWN_ROOTS[spkiHash];
    var s = (rootCert.subject + ' ' + rootCert.issuer).toLowerCase();
    if (/samsung|knox/.test(s)) return 'Samsung Knox';
    if (/key attestation ca|hardware attestation root|droid ca|google llc/.test(s)) return 'Google（未收录的根）';
    if (/aosp|android software attestation|android attestation/.test(s)) return 'AOSP（未收录的根）';
    return '未知（自签或非公开根）';
  }

  function parseKeyboxXml(text) {
    var doc = new DOMParser().parseFromString(text, 'application/xml');
    var perr = doc.getElementsByTagName('parsererror');
    if (perr && perr.length) throw new Error('XML 解析失败');
    var keyNodes = Array.prototype.slice.call(doc.getElementsByTagName('Key'));
    if (!keyNodes.length) throw new Error('没有找到 <Key> 节点');
    return keyNodes.map(function (k) {
      var priv = k.getElementsByTagName('PrivateKey')[0];
      var certs = Array.prototype.slice.call(k.getElementsByTagName('Certificate'));
      return {
        algorithm: (k.getAttribute('algorithm') || '').toLowerCase(),
        privateKey: priv ? priv.textContent : '',
        certs: certs.map(function (c) { return c.textContent; })
      };
    });
  }

  async function inspectKeybox(text) {
    var out = { ok: false, keys: [], errors: [] };
    var keys;
    try {
      keys = parseKeyboxXml(text);
    } catch (e) {
      out.errors.push(e.message);
      return out;
    }
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var info = {
        algorithm: k.algorithm || '未知',
        certCount: k.certs.length,
        chainOk: null,
        keyMatch: null,
        expired: null,
        notAfter: null,
        rootType: '未知',
        leafSerial: '',
        leafSubject: '',
        problems: []
      };
      try {
        var certs = k.certs.map(pemToDer).map(parseCert);
        var leaf = certs[0];
        info.leafSerial = leaf.serial;
        info.leafSubject = leaf.subject;
        info.notAfter = leaf.notAfter;
        var now = Date.now();
        info.expired = leaf.notAfter.getTime() < now;
        if (leaf.notBefore.getTime() > now) info.problems.push('证书尚未生效');
        if (info.expired) info.problems.push('证书已过期');

        var chainOk = true;
        for (var c = 0; c + 1 < certs.length; c++) {
          var v;
          try { v = await verifyCert(certs[c], certs[c + 1]); } catch (e) { v = null; }
          if (v === false) { chainOk = false; info.problems.push('第 ' + (c + 1) + ' 张证书签名校验失败'); break; }
          if (v === null) { chainOk = null; break; }
        }
        info.chainOk = chainOk;

        var rootCert = certs[certs.length - 1];
        try {
          var rh = await sha256hex(rootCert.spkiRaw);
          info.rootType = rootTypeOf(rootCert, rh);
        } catch (e) { /* 忽略 */ }

        try {
          info.keyMatch = await keyMatches(k.privateKey, leaf);
        } catch (e) {
          info.keyMatch = null;
          info.problems.push('私钥解析失败：' + e.message);
        }
        if (info.keyMatch === false) info.problems.push('私钥与证书不匹配');
      } catch (e) {
        info.problems.push(e.message);
      }
      out.keys.push(info);
    }
    out.ok = out.keys.length > 0 && out.keys.every(function (x) {
      return x.chainOk !== false && x.keyMatch !== false && !x.expired;
    });
    return out;
  }

  /* ---------------- 在线源 ---------------- */

  var SOURCES = [
    { id: 'yuri', name: 'Yurii Key', note: 'yurikey · 单层 Base64', url: 'https://raw.githubusercontent.com/Yurii0307/yurikey/main/key', decode: 'b64' },
    { id: 'meow', name: 'MeowDump', note: 'Integrity-Box · 10×Base64→Hex→ROT13', url: 'https://github.com/MeowDump/Integrity-Box/releases/download/archive/Megatron', decode: 'meow' },
    { id: 'jiang', name: '江江仓库', note: 'key.江江.com · 最新 keybox', url: 'https://key.xn--9swa.com/keybox/latest.xml', decode: 'raw', emptyHint: '仓库暂时没有可用 keybox，稍后再试或去 key.江江.com 看看。' }
  ];

  function rot13(s) {
    return s.replace(/[A-Za-z]/g, function (ch) {
      var c = ch.charCodeAt(0);
      var base = c >= 97 ? 97 : 65;
      return String.fromCharCode(((c - base + 13) % 26) + base);
    });
  }
  function hexToBytes(h) {
    var clean = String(h).replace(/[^0-9a-fA-F]/g, '');
    if (clean.length % 2) clean = clean.slice(0, -1);
    var u = new Uint8Array(clean.length / 2);
    for (var i = 0; i < u.length; i++) u[i] = parseInt(clean.substr(i * 2, 2), 16);
    return u;
  }
  function bytesToText(u) {
    var s = '';
    for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    try { return decodeURIComponent(escape(s)); } catch (e) { return s; }
  }

  function decodeSource(src, raw) {
    var text = String(raw).trim();
    if (!text) throw new Error('下载内容为空');
    if (src.decode === 'b64') {
      return bytesToText(b64ToBytes(text));
    }
    if (src.decode === 'meow') {
      var cur = text;
      for (var i = 0; i < 10; i++) cur = bytesToText(b64ToBytes(cur));
      var hexed = rot13(bytesToText(hexToBytes(cur)));
      return hexed;
    }
    if (src.decode === 'raw') return text;
    if (src.decode === 'tricky') {
      var b64 = bytesToText(hexToBytes(text));
      return bytesToText(b64ToBytes(b64));
    }
    throw new Error('未知的解码方式');
  }

  global.KBX = {
    MODDIR: MODDIR,
    API: API,
    available: hasKsu(),
    hasKsu: hasKsu,
    exec: exec,
    api: api,
    parseKV: parseKV,
    inspectKeybox: inspectKeybox,
    SOURCES: SOURCES,
    decodeSource: decodeSource,
    b64ToBytes: b64ToBytes,
    bytesToB64: bytesToB64,
    bytesToText: bytesToText
  };
})(window);
