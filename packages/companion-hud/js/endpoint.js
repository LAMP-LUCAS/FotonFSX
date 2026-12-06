/*
 * endpoint.js — porta padrão do WebSocket (versionado, estável).
 *
 * Valor padrão = 9001 (topologia original Onda 0).
 * Quando a stack é iniciada por `just up` / scripts/stack_up.py e a porta
 * negociada difere, o launcher grava `js/endpoint.runtime.js` (gitignored),
 * carregado logo depois deste arquivo e que sobrescreve `window.FOTON_WS_PORT`.
 * Não editar manualmente durante uma stack ativa.
 */
window.FOTON_WS_PORT = 9001;
