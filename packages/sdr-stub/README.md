# sdr-stub — catálogo SDR externo read-only (M2.3)

Publica o tópico `sdr.monitor` (contrato `contracts/sdr.monitor.v1.json`) no
relay WS 9001 via ingestão HTTP 9003.

Formato ratificado **L-W3**: URL + metadados de LiveATC / websdr / kiwisdr.

- **Não demodula**, não baixa áudio e não abre conexão com os streams.
- A única leitura é o catálogo local (`catalog.json`), validado stream a stream
  contra o contrato antes de publicar.
- Catálogo ausente/inválido: `degraded: true`; se havia catálogo anterior,
  `stale: true` e o último catálogo é mantido; se não havia, `source: "none"`,
  `count: 0`. Nunca silêncio interpretado como áudio válido.

## Uso

```powershell
python -m sdr_stub --once --ingest http://127.0.0.1:9003/publish
python -m sdr_stub --interval 120
python -m sdr_stub --catalog packages/sdr-stub/catalog.json
```

## Testes

```powershell
python -m pytest packages/sdr-stub -q
```

O teste `test_catalogo_padrao_publica_url_e_metadados` cobre o verificador A do
M2.3 (exemplo/estado validado contra o schema); a ausência de demodulação é
verificável pelo código do pacote (nenhuma chamada de áudio/DSP/rede de stream).
