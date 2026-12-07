import { existsSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const retiredPaths = ["/inventory","/petty-cash","/suppliers","/analytics","/customers","/repairs","/complaints","/purchases"]
const deletedFiles = ["src/pages/AnalyticsPage.tsx","src/pages/ComplaintsPage.tsx","src/pages/CustomersPage.tsx","src/pages/RepairsPage.tsx","src/pages/InventoryPage.tsx","src/pages/PurchasesPage.tsx","src/pages/PettyCashPage.tsx","src/pages/SuppliersPage.tsx","src/components/AdvancedErpGate.tsx"]
const app = readFileSync('src/App.tsx', 'utf8')
const rules = readFileSync('src/domain/rules.ts', 'utf8')
for (const path of retiredPaths) assert.ok(!app.includes('path="' + path + '"'), 'Retired route: ' + path)
for (const file of deletedFiles) assert.ok(!existsSync(file), 'Retired file: ' + file)
assert.ok(!/AdvancedErpGate|showAdvancedErp|ADVANCED_ERP_PATHS/.test(app + rules))
for (const path of ['/sites','/expenses','/attendance','/quotes','/salary','/todos','/liff/expense']) assert.ok(app.includes('path="' + path + '"'), 'Missing core route: ' + path)
console.log('V1.1 route retirement and retained core entry points verified')
