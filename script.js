document.addEventListener('DOMContentLoaded', () => {
    const inputArea = document.getElementById('inputSql');
    const outputArea = document.getElementById('outputSql');
    const btnCopy = document.getElementById('btnCopy');
    const btnClear = document.getElementById('btnClear');
    const statusBadge = document.getElementById('statusBadge');

    btnClear.addEventListener('click', () => {
        inputArea.value = '';
        outputArea.textContent = '';
        statusBadge.style.display = 'none';
        inputArea.focus();
    });

    inputArea.addEventListener('input', () => {
        const sql = inputArea.value;
        if (!sql.trim()) {
            outputArea.textContent = '';
            statusBadge.style.display = 'none';
            return;
        }

        const optimized = optimizeSql(sql);
        outputArea.textContent = optimized;
        statusBadge.style.display = 'block';
    });

    btnCopy.addEventListener('click', () => {
        const text = outputArea.textContent;
        if (text) {
            navigator.clipboard.writeText(text).then(() => {
                const originalText = btnCopy.textContent;
                btnCopy.textContent = '已复制!';
                setTimeout(() => {
                    btnCopy.textContent = originalText;
                }, 2000);
            });
        }
    });

    function optimizeSql(sql) {
        // 分割语句
        let statements = sql.split(';').map(s => s.trim()).filter(s => s.length > 0);
        let optimizedLines = [];
        let pendingInserts = {}; // { tableName: { columns: string, values: string[] } }

        const flushInserts = () => {
            for (const table in pendingInserts) {
                const item = pendingInserts[table];
                if (item.values.length > 0) {
                    optimizedLines.push(`INSERT IGNORE INTO ${table} ${item.columns} VALUES ${item.values.join(', ')};\n`);
                }
            }
            pendingInserts = {};
        };

        statements.forEach(stmt => {
            // 1. CREATE TABLE
            if (/^CREATE\s+TABLE\s+([^(]+)/i.test(stmt)) {
                flushInserts();
                let match = stmt.match(/^CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?(.+)/i);
                if (match && !match[1]) {
                    stmt = `CREATE TABLE IF NOT EXISTS ${match[2]}`;
                }
                optimizedLines.push(stmt + ';\n');
            }
            // 2. DROP TABLE
            else if (/^DROP\s+TABLE\s+/i.test(stmt)) {
                flushInserts();
                let match = stmt.match(/^DROP\s+TABLE\s+(IF\s+EXISTS\s+)?(.+)/i);
                if (match && !match[1]) {
                    stmt = `DROP TABLE IF EXISTS ${match[2]}`;
                }
                optimizedLines.push(stmt + ';\n');
            }
            // 3. ALTER TABLE ADD COLUMN
            else if (/^ALTER\s+TABLE\s+(\w+)\s+ADD\s+COLUMN\s+(\w+)\s+(.+)/i.test(stmt)) {
                flushInserts();
                let match = stmt.match(/^ALTER\s+TABLE\s+(\w+)\s+ADD\s+COLUMN\s+(\w+)\s+(.+)/i);
                const tableName = match[1];
                const columnName = match[2];
                const colDef = match[3];
                const procName = `add_column_${tableName}_${columnName}`;

                let proc = `DELIMITER //\nCREATE PROCEDURE IF NOT EXISTS ${procName}()\nBEGIN\n    DECLARE CONTINUE HANDLER FOR 1060 BEGIN END;\n    ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${colDef};\nEND //\nDELIMITER ;\nCALL ${procName}();\nDROP PROCEDURE IF EXISTS ${procName};\n`;
                optimizedLines.push(proc);
            }
            // 4. CREATE INDEX
            else if (/^CREATE\s+(UNIQUE\s+)?INDEX\s+(\w+)\s+ON\s+(\w+)\s*\((.+)\)/i.test(stmt)) {
                flushInserts();
                let match = stmt.match(/^CREATE\s+(UNIQUE\s+)?INDEX\s+(\w+)\s+ON\s+(\w+)\s*\((.+)\)/i);
                const isUnique = match[1] || '';
                const indexName = match[2];
                const tableName = match[3];
                const columns = match[4];
                const procName = `create_index_${tableName}_${indexName}`;

                let proc = `DELIMITER //\nCREATE PROCEDURE IF NOT EXISTS ${procName}()\nBEGIN\n    DECLARE CONTINUE HANDLER FOR 1061 BEGIN END;\n    DECLARE CONTINUE HANDLER FOR 1091 BEGIN END;\n    CREATE ${isUnique} INDEX ${indexName} ON ${tableName} (${columns});\nEND //\nDELIMITER ;\nCALL ${procName}();\nDROP PROCEDURE IF EXISTS ${procName};\n`;
                optimizedLines.push(proc);
            }
            // 5. INSERT INTO
            else if (/^INSERT\s+INTO\s+(\w+)\s*\(([^)]+)\)\s+VALUES\s*\((.+)\)/i.test(stmt)) {
                let match = stmt.match(/^INSERT\s+INTO\s+(\w+)\s*\(([^)]+)\)\s+VALUES\s*\((.+)\)/i);
                const tableName = match[1];
                const columns = `(${match[2]})`;
                const values = `(${match[3]})`;

                if (!pendingInserts[tableName]) {
                    pendingInserts[tableName] = { columns, values: [] };
                }

                // Only merge if columns match
                if (pendingInserts[tableName].columns === columns) {
                    pendingInserts[tableName].values.push(values);
                } else {
                    // Flush current if columns differ (unlikely but possible)
                    flushInserts();
                    pendingInserts[tableName] = { columns, values: [values] };
                }
            } else {
                flushInserts();
                optimizedLines.push(stmt + ';\n');
            }
        });

        flushInserts();
        return optimizedLines.join('\n');
    }
});
