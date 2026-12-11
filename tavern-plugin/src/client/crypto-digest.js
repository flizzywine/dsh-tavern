// SHA-256 fallback adapted from PR #113; installed in the main page and card frames without native SubtleCrypto
// (outside a secure context, e.g. http on a LAN address).
function installTavernCryptoSubtlePolyfill(host) {
	try {
		if (!host || !host.crypto) return;
		if (typeof host.crypto.randomUUID !== "function") {
			const randomUuid = function () {
				var bytes = new Uint8Array(16);
				if (typeof host.crypto.getRandomValues === "function") host.crypto.getRandomValues(bytes);
				else for (var i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
				bytes[6] = (bytes[6] & 0x0f) | 0x40;
				bytes[8] = (bytes[8] & 0x3f) | 0x80;
				var hex = "";
				for (var j = 0; j < 16; j++) hex += (bytes[j] < 16 ? "0" : "") + bytes[j].toString(16);
				return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
			};
			try { Object.defineProperty(host.crypto, "randomUUID", { configurable: true, value: randomUuid }); }
			catch (_e) { try { host.crypto.randomUUID = randomUuid; } catch (_e2) {} }
		}
		if (host.crypto.subtle) return;
		var K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
		function sha256Bytes(bytes) {
			var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
			var length = bytes.length;
			var total = Math.ceil((length + 9) / 64) * 64;
			var padded = new Uint8Array(total);
			padded.set(bytes); padded[length] = 0x80;
			var view = new DataView(padded.buffer);
			view.setUint32(total - 4, (length * 8) >>> 0);
			view.setUint32(total - 8, Math.floor(length * 8 / 4294967296));
			var w = new Array(64);
			for (var block = 0; block < total; block += 64) {
				for (var t = 0; t < 16; t++) w[t] = view.getUint32(block + t * 4);
				for (var t2 = 16; t2 < 64; t2++) {
					var s0 = ((w[t2 - 15] >>> 7) | (w[t2 - 15] << 25)) ^ ((w[t2 - 15] >>> 18) | (w[t2 - 15] << 14)) ^ (w[t2 - 15] >>> 3);
					var s1 = ((w[t2 - 2] >>> 17) | (w[t2 - 2] << 15)) ^ ((w[t2 - 2] >>> 19) | (w[t2 - 2] << 13)) ^ (w[t2 - 2] >>> 10);
					w[t2] = (w[t2 - 16] + s0 + w[t2 - 7] + s1) | 0;
				}
				var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
				for (var t3 = 0; t3 < 64; t3++) {
					var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
					var ch = (e & f) ^ (~e & g);
					var temp1 = (h + S1 + ch + K[t3] + w[t3]) | 0;
					var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
					var maj = (a & b) ^ (a & c) ^ (b & c);
					var temp2 = (S0 + maj) | 0;
					h = g; g = f; f = e; e = (d + temp1) | 0; d = c; c = b; b = a; a = (temp1 + temp2) | 0;
				}
				H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
				H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
			}
			var out = new Uint8Array(32);
			var outView = new DataView(out.buffer);
			for (var j = 0; j < 8; j++) outView.setUint32(j * 4, H[j] >>> 0);
			return out;
		}
		const subtle = {
			digest: function (algorithm, data) {
				return Promise.resolve().then(function () {
					var name = String(typeof algorithm === "object" && algorithm !== null ? algorithm.name : algorithm || "").toUpperCase().replace(/[-_]/g, "");
					if (name !== "SHA256") throw new Error((globalThis.__dshTavernT?.("cryptoDigest.178104ef") ?? "polyfill 仅支持 SHA-256"));
					if (!(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data)) throw new TypeError("digest requires an ArrayBuffer or view");
					var bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
					return sha256Bytes(bytes).buffer;
				});
			}
		};
		Object.defineProperty(host.crypto, "subtle", { configurable: true, value: subtle });
	} catch (_error) {}
}
