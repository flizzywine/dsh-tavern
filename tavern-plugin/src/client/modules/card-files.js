		function ascii(bytes, off, len) {
			let s = "";
			for (let i = 0; i < len; i++) s += String.fromCharCode(bytes[off + i]);
			return s;
		}
		const tavernCardCoverRevisions = new Map();
		function tavernCardImageUrl(path) {
			const revision = tavernCardCoverRevisions.get(path);
			return "/api/dsh-tavern/card-image?path=" + encodeURIComponent(path) + (revision ? "&v=" + revision : "");
		}
		function noteTavernCardCoverChanged(path) { tavernCardCoverRevisions.set(path, (tavernCardCoverRevisions.get(path) || 0) + 1); }

		function bytesToBase64(bytes) {
			let binary = "";
			for (let offset = 0; offset < bytes.length; offset += 32768) {
				binary += String.fromCharCode.apply(null, bytes.subarray(offset, Math.min(bytes.length, offset + 32768)));
			}
			return btoa(binary);
		}
