export const requestHashGoldenVector = {
  method: "get",
  url: "HTTPS://Example.COM:443/api/Weather/?b=2&a=1&b=3/",
  normalizedUrl: "https://example.com/api/Weather",
  sortedQueryParams: "a=1&b=2&b=3%2F",
  hash: "9a0c2116ec7dec14a649bad0cab1ab407ec5cd1144ef8d974cc9603b8d1f7bee",
} as const;

export const receiptIdGoldenVector = {
  input: {
    network: "eip155:84532",
    resource: "https://Example.COM/api/weather",
    merchantName: " Weather ",
    payTo: "0x1111111111111111111111111111111111111111",
    asset: "0x0fF5393387ad2f9f691FD6Fd28e07E3969e27e63",
    maxAmountRequired: "1000000",
    requestUrl: "https://example.com/api/weather?z=9&y=8",
    timestampBucket: 1715000000,
  },
  requestHash: "93892c28b862c1aebdf760514ce24986777b50e75012b58dc33551df17f1e6a1",
  preimage:
    "eip155:84532||https://example.com/api/weather||weather||0x1111111111111111111111111111111111111111||0x0ff5393387ad2f9f691fd6fd28e07e3969e27e63||1000000||93892c28b862c1aebdf760514ce24986777b50e75012b58dc33551df17f1e6a1||1715000000",
  receiptId: "09445579981322ddbcaf1aff53a3f60a223ef8a3c7a94e47c885487dfa3e3f81",
} as const;

export const outputSchemaHashGoldenVector = {
  schema: { z: 1, a: 2 },
  stableJson: "{\"a\":2,\"z\":1}",
  hash: "c2985c5ba6f7d2a55e768f92490ca09388e95bc4cccb9fdf11b15f4d42f93e73",
} as const;

export const paymentHeaderHashGoldenVector = {
  headerValue: "payload",
  hash: "239f59ed55e737c77147cf55ad0c1b030b6d7ee748a7426952f9b852d5a935e5",
} as const;
