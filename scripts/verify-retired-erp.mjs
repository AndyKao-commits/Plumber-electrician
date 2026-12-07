import { existsSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const retiredPaths = ["/inventory","/petty-cash","/suppliers","/analytics","/customers","/repairs","/complaints","/purchases"]
const deletedFiles = ["src/pages/AnalyticsPage.tsx","src/pages/ComplaintsPage.tsx","src/pages/CustomersPage.tsx","src/pages/RepairsPage.tsx","src/pages/InventoryPage.tsx","src/pages/PurchasesPage.tsx","src/pages/PettyCashPage.tsx","src/pages/SuppliersPage.tsx","src/components/AdvancedErpGate.tsx"]
deletedFiles.push(...["src/hooks/useAnalytics.ts","src/hooks/useCustomers.ts","src/hooks/useRepairs.ts","src/hooks/useComplaints.ts","src/hooks/usePurchases.ts","src/hooks/useInventory.ts","src/hooks/usePettyCash.ts","src/hooks/useSuppliers.ts"])
const app = readFileSync('src/App.tsx', 'utf8')
const rules = readFileSync('src/domain/rules.ts', 'utf8')
for (const path of retiredPaths) assert.ok(!app.includes('path="' + path + '"'), 'Retired route: ' + path)
for (const file of deletedFiles) assert.ok(!existsSync(file), 'Retired file: ' + file)
assert.ok(!/AdvancedErpGate|showAdvancedErp|ADVANCED_ERP_PATHS/.test(app + rules))
for (const path of ['/sites','/expenses','/attendance','/quotes','/salary','/todos','/liff/expense']) assert.ok(app.includes('path="' + path + '"'), 'Missing core route: ' + path)
console.log('V1.1 route retirement and retained core entry points verified')

const repo = readFileSync('src/lib/supabaseRepos.ts', 'utf8')
for (const method of ["listPurchases","listPendingPurchases","emergencyUsedToday","createPurchase","approvePurchase","rejectPurchase","cancelEmergencyPurchase","listCustomers","createCustomer","listCustomerContacts","addCustomerContact","listCustomerSiteLinks","linkCustomerToSite","listMaterials","listMaterialUnits","listMaterialSerials","addMaterialUnit","registerMaterialSerial","convertMaterialQty","listStockLocations","listStockBalances","listStockMovements","listStockReservations","ensureDefaultWarehouse","upsertStockBalanceDelta","appendStockMovement","transferStock","reserveStock","releaseReservation","listMaterialUsages","postMaterialUsage","createQuoteFromRepairUsages","inboundMaterial","listSuppliers","createSupplier","linkPurchaseSupplier","markPurchasePaid","listPettyCashAccounts","listPettyCashRequests","listPettyCashLedger","requestPettyCashTopUp","approvePettyCashTopUp","rejectPettyCashTopUp","disbursePettyCashTopUp","createMaterial","purchaseInbound","listRepairAssignments","assignRepair","listRepairVisits","recordRepairVisit","setRepairCaseStatus","listWarranties","createWarranty","listWarrantyAssessments","createWarrantyAssessment","listComplaints","createComplaint","setComplaintStatus","listRelatedRepairCases","linkRelatedRepairCases"]) assert.ok(!new RegExp('^  (?:async )?' + method + '\\(', 'm').test(repo), 'Retired ERP repository method: ' + method)
