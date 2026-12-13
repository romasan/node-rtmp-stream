/**
 * Анализ журнала пикселей: node tools/analyzePixels.js [путь-к-логу] > report.json
 * Быстрые интервалы < 1000 мс; регулярность — доля интервалов не длиннее
 * 10 минут, отличающихся от медианы не более чем на 5% или 100 мс.
 * Пространственные признаки описывают серии одного игрока и совместные
 * линии одного цвета. В отчёте координаты и номера строк исходного лога.
 * Сигналы требуют ручной проверки; общий IP может принадлежать прокси или сети.
 */
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
require('ts-node').register({ project: path.join(__dirname, '../apps/server/tsconfig.json'), transpileOnly: true });
const { createAnalysis, parsePixelLine, analyzeEvents } = require('../apps/server/utils/antibotAnalysis.ts');

async function analyze(file = path.join(__dirname, '../db/pixels.log')) {
    const analysis = createAnalysis();
    const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
    let lineNumber = 0;
    for await (const line of rl) {
        const event = parsePixelLine(line, ++lineNumber);
        if (event) analysis.add(event);
        else analysis.invalid();
    }
    return analysis.report();
}

if (require.main === module) {
    if (process.argv[2] === '--help' || process.argv[2] === '-h') {
        console.log('Usage: node tools/analyzePixels.js [log-file] > report.json\nDefault: db/pixels.log. Reports are heuristic and contain IP addresses.');
    } else {
        analyze(process.argv[2]).then(report => console.log(JSON.stringify(report, null, 2))).catch(error => {
            console.error(error.message);
            process.exitCode = 1;
        });
    }
}
module.exports = analyze;
module.exports.analyzeEvents = analyzeEvents;
module.exports.parsePixelLine = parsePixelLine;
