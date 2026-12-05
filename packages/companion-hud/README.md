# Companion HUD — Plêiades FSX (Onda 0)

Scaffold da interface web do módulo `companion-hud`. Exibe posição da aeronave em mapa (Leaflet + OpenStreetMap), telemetria básica de voo e saúde de memória VAS em tempo real.

## Pré-requisitos

- Python 3 (para servir os arquivos estáticos)
- `sim-bridge` (ou `sim-mock` em modo replay/mock) rodando e publicando em `ws://localhost:9001/sim`

## Como rodar

1. Inicie o servidor de arquivos estáticos na pasta do módulo:

```sh
python -m http.server 8080 --directory packages/companion-hud
```

2. Abra no navegador:

```
http://localhost:8080
```

3. Certifique-se de que o `sim-bridge` está rodando em:

```
ws://localhost:9001/sim
```

O HUD se conecta automaticamente como cliente WebSocket e consome os tópicos `sim.state` e `vas.metrics` (encapsulados em `event.envelope.v1`) sem transformador intermediário.

## Estrutura

```
packages/companion-hud/
├── index.html
├── css/
│   └── style.css
├── public/
│   └── vendor/          (Leaflet vendorizado por S3 — sem CDN em runtime)
└── js/
    ├── ws-client.js     (S2)
    ├── map.js           (S3)
    ├── vas-panel.js     (S4)
    └── telemetry.js     (S4)
```

## Notas

- Sem CDN externo em runtime: o Leaflet é vendorizado em `public/vendor/` (por S3).
- Divs obrigatórias presentes: `#map`, `#telemetry`, `#vas-panel`, `#status`.
- Não comite nada nesta entrega (o justfile será editado por S5).
