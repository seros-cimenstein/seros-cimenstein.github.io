/* level0/deep/09-linalg.js — the deep level, layer 9 of 13: linear algebra.
 * Owns the small dense linear algebra: eigSym, unitary and sandwich (with its scratch
 * arrays _ar/_ai, used only here).
 * Needs: nothing from the other parts.
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    /* ---------- small dense linear algebra (K <= 6) ---------- */
    // Cyclic Jacobi: eigenvalues ascending, eigenvectors as columns (orthonormal up to 1e-15).
    function eigSym(Ain, n) {
      const A = Float64Array.from(Ain);
      const W = new Float64Array(n * n);
      for (let i = 0; i < n; i++) W[i * n + i] = 1;
      for (let sweep = 0; sweep < 64; sweep++) {
        let off = 0;
        for (let p = 0; p < n - 1; p++) for (let q = p + 1; q < n; q++) off += A[p * n + q] * A[p * n + q];
        if (off < 1e-26) break;
        for (let p = 0; p < n - 1; p++) {
          for (let q = p + 1; q < n; q++) {
            const apq = A[p * n + q];
            if (Math.abs(apq) < 1e-18) continue;
            const app = A[p * n + p], aqq = A[q * n + q];
            const theta = (aqq - app) / (2 * apq);
            const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
            const c = 1 / Math.sqrt(t * t + 1), s = t * c;
            for (let k = 0; k < n; k++) {
              const akp = A[k * n + p], akq = A[k * n + q];
              A[k * n + p] = c * akp - s * akq;
              A[k * n + q] = s * akp + c * akq;
            }
            for (let k = 0; k < n; k++) {
              const apk = A[p * n + k], aqk = A[q * n + k];
              A[p * n + k] = c * apk - s * aqk;
              A[q * n + k] = s * apk + c * aqk;
            }
            for (let k = 0; k < n; k++) {
              const wkp = W[k * n + p], wkq = W[k * n + q];
              W[k * n + p] = c * wkp - s * wkq;
              W[k * n + q] = s * wkp + c * wkq;
            }
          }
        }
      }
      const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => A[a * n + a] - A[b * n + b] || a - b);
      const eps = new Float64Array(n);
      const V = new Float64Array(n * n);
      for (let j = 0; j < n; j++) {
        eps[j] = A[idx[j] * n + idx[j]];
        for (let k = 0; k < n; k++) V[k * n + j] = W[k * n + idx[j]];
      }
      return { eps, V };
    }

    // U = exp(-i H t) as complex re/im from an eigendecomposition of H.
    function unitary(eps, V, n, t) {
      const ur = new Float64Array(n * n), ui = new Float64Array(n * n);
      for (let a = 0; a < n; a++) {
        for (let b = 0; b < n; b++) {
          let re = 0, im = 0;
          for (let j = 0; j < n; j++) {
            const w = V[a * n + j] * V[b * n + j];
            const ph = -eps[j] * t;
            re += w * Math.cos(ph);
            im += w * Math.sin(ph);
          }
          ur[a * n + b] = re;
          ui[a * n + b] = im;
        }
      }
      return { ur, ui };
    }

    // rho <- U rho U^dagger for a Hermitian n x n density matrix.
    const _ar = new Float64Array(64), _ai = new Float64Array(64);
    function sandwich(rhoRe, rhoIm, n, ur, ui) {
      // A = U rho
      for (let a = 0; a < n; a++) {
        for (let b = 0; b < n; b++) {
          let re = 0, im = 0;
          for (let j = 0; j < n; j++) {
            const xr = ur[a * n + j], xi = ui[a * n + j];
            const yr = rhoRe[j * n + b], yi = rhoIm[j * n + b];
            re += xr * yr - xi * yi;
            im += xr * yi + xi * yr;
          }
          _ar[a * n + b] = re;
          _ai[a * n + b] = im;
        }
      }
      // rho = A U^dagger   (U^dagger[a][b] = conj(U[b][a]))
      for (let a = 0; a < n; a++) {
        for (let b = 0; b < n; b++) {
          let re = 0, im = 0;
          for (let j = 0; j < n; j++) {
            const xr = _ar[a * n + j], xi = _ai[a * n + j];
            const yr = ur[b * n + j], yi = -ui[b * n + j];
            re += xr * yr - xi * yi;
            im += xr * yi + xi * yr;
          }
          rhoRe[a * n + b] = re;
          rhoIm[a * n + b] = im;
        }
      }
    }

    Object.assign(S, { eigSym, unitary, sandwich });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['09-linalg'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
