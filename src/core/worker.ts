/** Worker を、このページと同じ CSP（外への通信の禁止）の下で動かすための入口。Worker は必ずここから作る。 */

const starters = new Map<string, string>()

/**
 * url には `import url from './worker.ts?worker&url'` で得た住所を渡す。
 * ふつうに作った Worker は、ページの meta に書いた CSP を引き継がず、外と通信できてしまう。
 * blob から作った Worker は引き継ぐので、目的のファイルを読み込むだけの1行を blob にして起動する。
 */
export function startWorker(url: string): Worker {
  let starter = starters.get(url)
  if (!starter) {
    const code = `import ${JSON.stringify(new URL(url, document.baseURI).href)}`
    starter = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
    starters.set(url, starter)
  }
  return new Worker(starter, { type: 'module' })
}
