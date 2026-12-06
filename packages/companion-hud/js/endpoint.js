/*
 * endpoint.js — porta do WebSocket negociada pelo launcher da stack.
 *
 * scripts/stack_up.py sobrescreve este arquivo na subida e restaura este
 * conteúdo no desligamento. Valor padrão = 9001 (topologia original Onda 0).
 * Não editar manualmente durante uma stack ativa.
 */
window.FOTON_WS_PORT = 9001;
