import fs from 'fs';
import path from 'path';
import vm from 'vm';

const SPREADSHEET_DIR = path.resolve(__dirname, '../../spreadsheet');

export const BASE_GAS_FILES = [
  'shared/Utilities.js',
  'domain/DomainRules.js',
  'domain/EventMatching.js'
];

/**
 * GAS スクリプトを vm コンテキストに順次読み込む共通ローダー
 * 共通3ファイル（共通関数 / ドメインルール / イベント照合）を先に読み込んだ後、
 * 指定された追加ファイルを読み込む。
 * @param {Object} context - vm グローバルコンテキスト
 * @param {string[]} [extraFiles=[]] - 追加で読み込む spreadsheet/ 配下のファイル名配列
 * @param {string} [returnExpr] - 最後に評価して返す式（例: 'DiscordClient'）
 * @returns {*} returnExpr 指定時はその評価結果、未指定時は context
 */
export function loadGasScripts(context, extraFiles = [], returnExpr) {
  vm.createContext(context);
  const files = [...BASE_GAS_FILES, ...extraFiles];
  files.forEach((fileName) => {
    const filePath = path.join(SPREADSHEET_DIR, fileName);
    const code = fs.readFileSync(filePath, 'utf8');
    vm.runInContext(code, context, { filename: fileName });
  });
  return returnExpr ? vm.runInContext(`${returnExpr};`, context) : context;
}
