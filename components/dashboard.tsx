'use client'

import { supabase } from "@/libs/supabase"
import { Product, ProductVariant, salesTransaction, ProductAnalytics } from "@/types"
import { useEffect, useState, useMemo, useCallback, useRef, type ReactNode } from "react"
import { ChevronLeft, ChevronRight, Plus, Trash2, X } from "lucide-react"
import Link from "next/link"

// Helper to extract local YYYY-MM-DD from any date string or Date object
function getLocalDateString(dateInput: string | Date): string {
    const d = new Date(dateInput)
    if (isNaN(d.getTime())) return ''
    const year = d.getFullYear()
    const month = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
}

// Format friendly date like "19 Oct 2026"
function formatFriendlyDate(dateStr: string): string {
    if (!dateStr) return ''
    const parts = dateStr.split('-').map(Number)
    if (parts.length !== 3 || parts.some(isNaN)) return dateStr
    const [y, m, d] = parts
    const date = new Date(y, m - 1, d)
    return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

// Format friendly month like "October 2026"
function formatFriendlyMonth(monthStr: string): string {
    if (!monthStr) return ''
    const parts = monthStr.split('-').map(Number)
    if (parts.length !== 2 || parts.some(isNaN)) return monthStr
    const [y, m] = parts
    const date = new Date(y, m - 1, 1)
    return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
}

export type DateFilterType = 'all' | 'today' | 'this_week' | 'this_month' | 'last_month' | 'by_month' | 'custom'

// Helper to determine fraction multiplier of a portion (e.g. "Full Bag" -> 1.0, "1/2 Bag" -> 0.5, "1/4 Bag" -> 0.25, "1/12 Bag" -> 1/12, "2/12 bag" -> 2/12)
export function getUnitMultiplier(unitName: string): number {
    if (!unitName) return 1.0
    const lower = unitName.toLowerCase().trim()

    // 1. Explicit fractions like "1/12", "2/12", "1/4", "1/2", "3/4", "1/8", "1/3", etc.
    const fractionMatch = lower.match(/(\d+)\s*\/\s*(\d+)/)
    if (fractionMatch) {
        const num = parseFloat(fractionMatch[1])
        const den = parseFloat(fractionMatch[2])
        if (den > 0) return num / den
    }

    // 2. Word-based fractions
    if (lower.includes('half') || lower.includes('1/2')) return 0.5
    if (lower.includes('quarter') || lower.includes('1/4')) return 0.25
    if (lower.includes('third') || lower.includes('1/3')) return 1 / 3
    if (lower.includes('eighth') || lower.includes('1/8')) return 0.125
    if (lower.includes('full') || lower.includes('single') || lower.includes('whole')) return 1.0

    return 1.0
}

// Keep stock precise, so selling twelve 1/12 bags uses up exactly one bag.
// Tiny leftovers from repeating decimals are snapped to the nearest 0.01, and stock never goes below zero.
export function normalizeStock(value: number): number {
    const nearestCent = Math.round(value * 100) / 100
    const precise = Math.abs(value - nearestCent) < 0.000001 ? nearestCent : Math.round(value * 1e8) / 1e8
    return Math.max(0, precise)
}

// Show stock with at most 2 decimals (e.g. 0.91666667 -> "0.92"). For display only, never for calculations.
export function formatStock(value: number | undefined): string {
    return (value ?? 0).toLocaleString('en-US', { maximumFractionDigits: 2 })
}

// Helper to generate a human-readable explanation of how the cost is divided
export function getUnitPortionLabel(unitName: string): string {
    if (!unitName) return ''
    const match = unitName.match(/(\d+)\s*\/\s*(\d+)/)
    if (match) {
        const num = parseInt(match[1], 10)
        const den = parseInt(match[2], 10)
        if (den > 0) {
            if (num === 1) {
                return `Cost ÷ ${den}`
            } else {
                return `Cost × ${num} ÷ ${den}`
            }
        }
    }
    const lower = unitName.toLowerCase()
    if (lower.includes('half')) return 'Cost ÷ 2'
    if (lower.includes('quarter')) return 'Cost ÷ 4'
    if (lower.includes('third')) return 'Cost ÷ 3'
    if (lower.includes('eighth')) return 'Cost ÷ 8'
    if (lower.includes('full') || lower.includes('single') || lower.includes('whole')) return 'Full Cost'
    
    const mult = getUnitMultiplier(unitName)
    if (mult === 1) return 'Full Cost'
    return `${(mult * 100).toFixed(1)}% of full cost`
}

// Money, e.g. "₦6,666.67" or "−₦500"
function naira(amount: number): string {
    return `${amount < 0 ? '−' : ''}₦${Math.abs(amount).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`
}

// Cost of one portion, e.g. a 1/4 bag of an ₦80,000 bag is ₦20,000
function getPortionCost(product: Product | null, unitName: string): number {
    return Math.round((product?.cost_price || 0) * getUnitMultiplier(unitName) * 100) / 100
}

// The word all of a product's portions share ("Full Bag", "1/2 Bag" -> "bag"), or null if they differ
function getSharedUnit(product: Product | null): string | null {
    const lastWords = (product?.variants || []).map(v => v.unit_name.trim().split(/\s+/).pop()?.toLowerCase() || '')
    const first = lastWords[0]
    return first && /^[a-z]+$/.test(first) && lastWords.every(w => w === first) ? first : null
}

// Stock with its unit, e.g. "11.92 bags"
function describeStock(product: Product | null, amount: number | undefined): string {
    const unit = getSharedUnit(product) || 'unit'
    const isSingular = formatStock(amount) === '1' || unit === 'kg'
    return `${formatStock(amount)} ${unit}${isSingular ? '' : 's'}`
}

// What was sold, e.g. "Rice, 1/12 bag × 2"
function describeSale(items: string): string {
    const { productName, portionName, quantity } = parseTransactionItems(items)
    return `${productName}${portionName ? `, ${portionName.toLowerCase()}` : ''}${quantity !== 1 ? ` × ${quantity}` : ''}`
}

// When it was sold. Older sales were saved without a real time (exactly midnight UTC), so only their date is shown.
function describeWhen(dateInput: string): string {
    const d = new Date(dateInput)
    if (isNaN(d.getTime())) return ''
    const hasTime = !(d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0)
    const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    if (getLocalDateString(d) === getLocalDateString(new Date())) return hasTime ? time : 'Today'
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
}

// Sales made today keep the real time. Sales entered for another day are saved at noon on that day.
function toSaleTimestamp(localDate: string): string {
    if (!localDate || localDate === getLocalDateString(new Date())) return new Date().toISOString()
    return new Date(`${localDate}T12:00:00`).toISOString()
}

type Notice = { text: string; tone: 'success' | 'error' }
type UndoableSale = { transactionId: string; productId: string; stockUsed: number }

// Helper to parse product name, portion name, and quantity from transaction items string
export function parseTransactionItems(itemsStr: string): { productName: string; portionName: string; quantity: number } {
    if (!itemsStr) return { productName: '', portionName: '', quantity: 1 }
    const match = itemsStr.match(/^([^(:]+)(?:\s*\((.*?)\))?:\s*([0-9.]+)/)
    if (match) {
        return {
            productName: match[1].trim(),
            portionName: match[2] ? match[2].trim() : '',
            quantity: Number(match[3]) || 1
        }
    }
    const colonParts = itemsStr.split(':')
    return {
        productName: colonParts[0].trim(),
        portionName: '',
        quantity: colonParts[1] ? Number(colonParts[1].trim()) || 1 : 1
    }
}

// Helper to parse product name, stock, prices, and encoded units from Supabase
function parseProductRecord(row: any): Product {
    const rawName: string = row.name || ''
    
    // Check if name is formatted as: "Product Name (Unit 1 | Unit 2 | Unit 3)"
    const match = rawName.match(/^(.*?)\s*\((.*?)\)$/)
    const cleanName = match ? match[1].trim() : rawName.trim()
    const unitsList = match ? match[2].split('|').map(u => u.trim()).filter(Boolean) : []

    // Check localStorage cache as fallback for units
    let cachedUnits: string[] = []
    if (unitsList.length === 0 && typeof window !== 'undefined') {
        try {
            const raw = localStorage.getItem(`veriscale_units_${row.id}`)
            if (raw) cachedUnits = JSON.parse(raw)
        } catch {}
    }

    const finalUnits = unitsList.length > 0 ? unitsList : (cachedUnits.length > 0 ? cachedUnits : ['Single Piece'])

    return {
        id: String(row.id),
        name: cleanName,
        stock: typeof row.stock === 'number' ? row.stock : (Number(row.stock) || 0),
        cost_price: typeof row.cost_price === 'number' ? row.cost_price : (Number(row.cost_price) || 0),
        price: typeof row.price === 'number' ? row.price : (Number(row.price) || 0),
        variants: finalUnits.map((unitName, idx) => ({
            id: `${row.id}-v${idx}`,
            product_id: String(row.id),
            unit_name: unitName
        }))
    }
}

export default function Dashboard() {
    // Data State
    const [products, setProducts] = useState<Product[]>([])
    const [transactions, setTransactions] = useState<salesTransaction[]>([])
    const [loading, setLoading] = useState<boolean>(true)
    const [error, setError] = useState<string | null>(null)

    // Quick Record Sale Form State
    const [selectedProductId, setSelectedProductId] = useState<string>('')
    const [selectedVariantId, setSelectedVariantId] = useState<string>('')
    const [sellingPrice, setSellingPrice] = useState<number | ''>('')
    const [quantity, setQuantity] = useState<number | ''>(1)
    const [transactionDate, setTransactionDate] = useState<string>('') // empty means today
    const [isSubmitting, setIsSubmitting] = useState<boolean>(false)
    const [showAllSales, setShowAllSales] = useState<boolean>(false)

    // Messages and undo
    const [notice, setNotice] = useState<Notice | null>(null)
    const [undoableSale, setUndoableSale] = useState<UndoableSale | null>(null)

    function notify(text: string, tone: Notice['tone'] = 'success') {
        setUndoableSale(null)
        setNotice({ text, tone })
    }

    // Success messages clear themselves; errors stay until closed
    useEffect(() => {
        if (!notice || notice.tone === 'error') return
        const timer = setTimeout(() => {
            setNotice(null)
            setUndoableSale(null)
        }, 10000)
        return () => clearTimeout(timer)
    }, [notice])

    // Date Filtering & Sequence State
    const [dateFilterType, setDateFilterType] = useState<DateFilterType>('today')
    const [startDate, setStartDate] = useState<string>('')
    const [endDate, setEndDate] = useState<string>('')
    const [selectedMonth, setSelectedMonth] = useState<string>(() => {
        const d = new Date()
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    })

    const stepMonth = (delta: number) => {
        const [y, m] = selectedMonth.split('-').map(Number)
        const d = new Date(y, m - 1 + delta, 1)
        const newMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
        setSelectedMonth(newMonth)
        setDateFilterType('by_month')
    }

    // Modal State for Products & Stock (Cost Price and Quantity Bought)
    const [isProductModalOpen, setIsProductModalOpen] = useState<boolean>(false)
    const [editingProduct, setEditingProduct] = useState<Product | null>(null)
    const [newProductName, setNewProductName] = useState<string>('')
    const [newCostPrice, setNewCostPrice] = useState<number | ''>('')
    const [newStock, setNewStock] = useState<number | ''>('')
    const [isSavingProduct, setIsSavingProduct] = useState<boolean>(false)
    const [unitNames, setUnitNames] = useState<string[]>(['Full Bag', '1/2 Bag', '1/4 Bag', '2/12 bag', '1/12 Bag'])

    // Quick Restock Modal State
    const [restockProduct, setRestockProduct] = useState<Product | null>(null)
    const [restockQuantity, setRestockQuantity] = useState<number | ''>('')
    const [isRestocking, setIsRestocking] = useState<boolean>(false)

    // Edit Transaction Modal State
    const [editingTransaction, setEditingTransaction] = useState<salesTransaction | null>(null)
    const [editTxProductId, setEditTxProductId] = useState<string>('')
    const [editTxVariantId, setEditTxVariantId] = useState<string>('')
    const [editTxQuantity, setEditTxQuantity] = useState<number | ''>(1)
    const [editTxCostPrice, setEditTxCostPrice] = useState<number | ''>('')
    const [editTxSellingPrice, setEditTxSellingPrice] = useState<number | ''>('')
    const [editTxDate, setEditTxDate] = useState<string>('')
    const [isSavingTx, setIsSavingTx] = useState<boolean>(false)

    const loadedUserId = useRef<string | null>(null)
    // Fetch live user data from Supabase
    const fetchData = useCallback(async () => {
        setLoading(true)
        setError(null)
        try {
            // 1. Check Authentication First
            const { data: { user }, error: userError } = await supabase.auth.getUser()
            if (userError || !user) {
                setError("Authentication Required. Please log in to manage your sales dashboard.")
                setLoading(false)
                loadedUserId.current = null
                return
            }

            // 2. Fetch Transactions for this user
            const { data: dbTransaction, error: tranError } = await supabase
                .from('transactions')
                .select('*')
                .order('date', { ascending: false })
            
            if (tranError) throw tranError

            if (dbTransaction) {
                const formattedTransactions: salesTransaction[] = dbTransaction.map((t: any) => ({
                    id: String(t.id),
                    date: t.date,
                    items: t.items || 'Sales Item: 1',
                    totalAmount: Number(t.total_amount) || 0,
                    totalProfit: Number(t.total_profit) || 0,
                }))
                setTransactions(formattedTransactions)
            } else {
                setTransactions([])
            }

            // 3. Fetch Products for this user
            const { data: dbProducts, error: prodError } = await supabase
                .from('products')
                .select('*')
                .order('created_at', { ascending: false })

            if (!prodError && dbProducts && dbProducts.length > 0) {
                const formattedProducts: Product[] = dbProducts.map(parseProductRecord)
                setProducts(formattedProducts)
                
                // Auto-select the first product
                const firstProd = formattedProducts[0]
                setSelectedProductId(firstProd.id)
                setSelectedVariantId(firstProd.variants?.[0]?.id || '')
                setSellingPrice('') // The seller enters the selling price themselves
            } else {
                // User has no products yet
                setProducts([])
                setSelectedProductId('')
                setSelectedVariantId('')
                setSellingPrice('')
            }

        } catch (err: any) {
            console.error('Error loading data from Supabase:', err)
            setError(err.message || 'Failed to fetch data from Supabase')
        } finally {
            setLoading(false)
        }
    }, [])

    useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
        const userId = session?.user?.id ?? null

        if (!userId) {
            loadedUserId.current = null
            setError("Authentication Required. Please log in to manage your sales dashboard.")
            setTransactions([])
            setProducts([])
            setLoading(false)
            return
        }

        // Same person came back to the tab: keep the form
        if (userId === loadedUserId.current) return

        loadedUserId.current = userId
        fetchData()
    })

    return () => subscription.unsubscribe()
}, [fetchData])

    // Active selected product and variant references
    const activeProduct = useMemo(() => {
        return products.find(p => p.id === selectedProductId) || null
    }, [products, selectedProductId])

    const activeVariant = useMemo(() => {
        if (!activeProduct || !activeProduct.variants) return null
        return activeProduct.variants.find(v => v.id === selectedVariantId) || activeProduct.variants[0] || null
    }, [activeProduct, selectedVariantId])

    // When the product changes, select its first portion
    function handleProductChange(newProdId: string) {
        setSelectedProductId(newProdId)
        setSelectedVariantId(products.find(p => p.id === newProdId)?.variants?.[0]?.id || '')
        setSellingPrice('')
    }

    // When the portion changes, the old selling price no longer applies
    function handleVariantChange(newVarId: string) {
        setSelectedVariantId(newVarId)
        setSellingPrice('')
    }

    // Dialogs
    function closeProductDialog() {
        setIsProductModalOpen(false)
        setEditingProduct(null)
    }

    function closeRestockDialog() {
        setRestockProduct(null)
        setRestockQuantity('')
    }

    async function handleOpenCreateModal() {
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) {
            setError("Authentication Required. Please log in to add products.")
            return
        }
        setNotice(null)
        setEditingProduct(null)
        setNewProductName('')
        setNewCostPrice('')
        setNewStock('')
        setUnitNames(['Full Bag', '1/2 Bag', '1/4 Bag', '2/12 bag', '1/12 Bag'])
        setIsProductModalOpen(true)
    }

    async function handleOpenEditModal(prod: Product) {
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) {
            setError("Authentication Required. Please log in to edit products.")
            return
        }
        setNotice(null)
        setEditingProduct(prod)
        setNewProductName(prod.name)
        setNewCostPrice(prod.cost_price !== undefined ? prod.cost_price : '')
        setNewStock(prod.stock !== undefined ? Math.round(prod.stock * 100) / 100 : '')
        const existingUnits = prod.variants && prod.variants.length > 0 
            ? prod.variants.map(v => v.unit_name) 
            : ['Full Bag', '1/2 Bag', '1/4 Bag', '2/12 bag', '1/12 Bag']
        setUnitNames(existingUnits)
        setIsProductModalOpen(true)
    }

    function handleOpenRestockModal(prod: Product) {
        setNotice(null)
        setRestockProduct(prod)
        setRestockQuantity('')
    }

    // Active transaction editing references
    const activeEditProduct = useMemo(() => {
        return products.find(p => p.id === editTxProductId) || null
    }, [products, editTxProductId])

    const activeEditVariant = useMemo(() => {
        if (!activeEditProduct || !activeEditProduct.variants) return null
        return activeEditProduct.variants.find(v => v.id === editTxVariantId) || activeEditProduct.variants[0] || null
    }, [activeEditProduct, editTxVariantId])

    const editLiveQty = typeof editTxQuantity === 'number' ? editTxQuantity : (Number(editTxQuantity) || 0)
    const editLiveSellPrice = typeof editTxSellingPrice === 'number' ? editTxSellingPrice : (Number(editTxSellingPrice) || 0)
    const editLiveCostPrice = typeof editTxCostPrice === 'number' ? editTxCostPrice : (Number(editTxCostPrice) || 0)

    const editLiveTotalAmount = Math.round(editLiveQty * editLiveSellPrice * 100) / 100
    const editLiveTotalCost = Math.round(editLiveQty * editLiveCostPrice * 100) / 100
    const editLiveTotalProfit = Math.round((editLiveTotalAmount - editLiveTotalCost) * 100) / 100

    function handleOpenEditTransaction(tx: salesTransaction) {
        setNotice(null)
        setEditingTransaction(tx)
        const parsed = parseTransactionItems(tx.items)

        const matchedProd = products.find(p => p.name.toLowerCase().trim() === parsed.productName.toLowerCase().trim()) || products[0] || null

        if (matchedProd) {
            setEditTxProductId(matchedProd.id)
            let matchedVar = matchedProd.variants?.find(v => v.unit_name.toLowerCase().trim() === parsed.portionName.toLowerCase().trim())
            if (!matchedVar && matchedProd.variants && matchedProd.variants.length > 0) {
                matchedVar = matchedProd.variants[0]
            }
            setEditTxVariantId(matchedVar ? matchedVar.id : '')

            if (matchedVar) {
                const mult = getUnitMultiplier(matchedVar.unit_name)
                const calculatedCost = Math.round((matchedProd.cost_price || 0) * mult * 100) / 100
                setEditTxCostPrice(calculatedCost > 0 ? calculatedCost : '')
            } else {
                setEditTxCostPrice(matchedProd.cost_price || '')
            }
        } else {
            setEditTxProductId('')
            setEditTxVariantId('')
            setEditTxCostPrice('')
        }

        const parsedQty = parsed.quantity > 0 ? parsed.quantity : 1
        setEditTxQuantity(parsedQty)

        const unitSell = Math.round((tx.totalAmount / parsedQty) * 100) / 100
        setEditTxSellingPrice(unitSell > 0 ? unitSell : '')

        const txDateStr = getLocalDateString(tx.date) || getLocalDateString(new Date())
        setEditTxDate(txDateStr)
    }

    function handleEditTxProductChange(newProdId: string) {
        setEditTxProductId(newProdId)
        const prod = products.find(p => p.id === newProdId)
        if (prod && prod.variants && prod.variants.length > 0) {
            const firstVar = prod.variants[0]
            setEditTxVariantId(firstVar.id)
            const mult = getUnitMultiplier(firstVar.unit_name)
            const calculatedCost = Math.round((prod.cost_price || 0) * mult * 100) / 100
            setEditTxCostPrice(calculatedCost > 0 ? calculatedCost : '')
        } else {
            setEditTxVariantId('')
            setEditTxCostPrice(prod?.cost_price && prod.cost_price > 0 ? prod.cost_price : '')
        }
    }

    function handleEditTxVariantChange(newVarId: string) {
        setEditTxVariantId(newVarId)
        const prod = products.find(p => p.id === editTxProductId)
        if (!prod) return
        const variant = prod.variants?.find(v => v.id === newVarId)
        if (variant) {
            const mult = getUnitMultiplier(variant.unit_name)
            const calculatedCost = Math.round((prod.cost_price || 0) * mult * 100) / 100
            setEditTxCostPrice(calculatedCost > 0 ? calculatedCost : '')
        }
    }

    async function handleUpdateTransaction(e: React.FormEvent) {
        e.preventDefault()
        if (!editingTransaction) return

        const { data: { user } } = await supabase.auth.getUser()
        if (!user) {
            setError("Authentication Required. Please log in to edit transactions.")
            return
        }

        if (!activeEditProduct || !activeEditVariant) {
            notify('Please select a valid product and portion unit.', 'error')
            return
        }

        if (editTxSellingPrice === '' || editLiveSellPrice <= 0) {
            notify('Please enter a valid selling price.', 'error')
            return
        }

        if (editLiveQty <= 0) {
            notify('Enter how many you sold.', 'error')
            return
        }

        setIsSavingTx(true)

        try {
            const newItemsString = `${activeEditProduct.name} (${activeEditVariant.unit_name}): ${editLiveQty}`
            
            let newDateIso = new Date().toISOString()
            if (editTxDate) {
                const existingTime = editingTransaction.date ? new Date(editingTransaction.date).toTimeString().split(' ')[0] : '12:00:00'
                const combined = new Date(`${editTxDate}T${existingTime}`)
                newDateIso = isNaN(combined.getTime()) ? new Date(editTxDate).toISOString() : combined.toISOString()
            }

            // Inventory Stock Adjustment:
            // 1. Calculate stock originally deducted by the old transaction
            const oldParsed = parseTransactionItems(editingTransaction.items)
            const oldProduct = products.find(p => p.name.toLowerCase().trim() === oldParsed.productName.toLowerCase().trim())
            const oldMultiplier = getUnitMultiplier(oldParsed.portionName)
            const oldStockUsed = oldParsed.quantity * oldMultiplier

            // 2. Calculate stock required by the updated transaction
            const newMultiplier = getUnitMultiplier(activeEditVariant.unit_name)
            const newStockUsed = editLiveQty * newMultiplier

            if (oldProduct && oldProduct.id === activeEditProduct.id) {
                // Same product: net stock difference (restores old, deducts new)
                const stockDifference = oldStockUsed - newStockUsed
                const updatedStock = normalizeStock((activeEditProduct.stock || 0) + stockDifference)

                await supabase
                    .from('products')
                    .update({ stock: updatedStock })
                    .eq('id', activeEditProduct.id)

                setProducts(prev => prev.map(p => p.id === activeEditProduct.id ? { ...p, stock: updatedStock } : p))
            } else {
                // Product changed!
                // Restore stock to old product if it exists
                if (oldProduct) {
                    const restoredOldStock = normalizeStock((oldProduct.stock || 0) + oldStockUsed)
                    await supabase
                        .from('products')
                        .update({ stock: restoredOldStock })
                        .eq('id', oldProduct.id)

                    setProducts(prev => prev.map(p => p.id === oldProduct.id ? { ...p, stock: restoredOldStock } : p))
                }

                // Deduct stock from new product
                const newProductStock = normalizeStock((activeEditProduct.stock || 0) - newStockUsed)
                await supabase
                    .from('products')
                    .update({ stock: newProductStock })
                    .eq('id', activeEditProduct.id)

                setProducts(prev => prev.map(p => p.id === activeEditProduct.id ? { ...p, stock: newProductStock } : p))
            }

            // Update transaction record in Supabase
            const parsedTxId = isNaN(Number(editingTransaction.id)) ? editingTransaction.id : Number(editingTransaction.id)
            const { error: txUpdateErr } = await supabase
                .from('transactions')
                .update({
                    date: newDateIso,
                    items: newItemsString,
                    total_amount: editLiveTotalAmount,
                    total_profit: editLiveTotalProfit
                })
                .eq('id', parsedTxId)

            if (txUpdateErr) throw txUpdateErr

            // Update local transactions state
            setTransactions(prev => prev.map(t => t.id === editingTransaction.id ? {
                ...t,
                date: newDateIso,
                items: newItemsString,
                totalAmount: editLiveTotalAmount,
                totalProfit: editLiveTotalProfit
            } : t))

            setEditingTransaction(null)
            notify('Sale updated.')
        } catch (err: any) {
            console.error('Update transaction error:', err)
            notify(err.message || 'Failed to update transaction.', 'error')
        } finally {
            setIsSavingTx(false)
        }
    }

    // Delete Product handler
    async function handleDeleteProduct(prodId: string, prodName: string) {
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) {
            setError("Authentication Required. Please log in to delete goods.")
            return
        }

        if (!confirm(`Delete "${prodName}"? Its past sales will stay in your records.`)) return
        try {
            const { error: delError } = await supabase.from('products').delete().eq('id', prodId)
            if (delError) throw delError

            if (typeof window !== 'undefined') {
                try {
                    localStorage.removeItem(`veriscale_units_${prodId}`)
                } catch {}
            }

            setProducts(prev => {
                const remaining = prev.filter(p => p.id !== prodId)
                if (selectedProductId === prodId) {
                    if (remaining.length > 0) {
                        setSelectedProductId(remaining[0].id)
                        setSelectedVariantId(remaining[0].variants?.[0]?.id || '')
                    } else {
                        setSelectedProductId('')
                        setSelectedVariantId('')
                    }
                }
                return remaining
            })

            notify(`${prodName} deleted.`)
        } catch (err: any) {
            console.error('Delete product error:', err)
            notify(err.message || `Failed to delete "${prodName}".`, 'error')
        }
    }

    // Live Calculations
    const qty = typeof quantity === 'number' ? quantity : (Number(quantity) || 0)
    const sellPrice = typeof sellingPrice === 'number' ? sellingPrice : (Number(sellingPrice) || 0)
    const buyPrice = getPortionCost(activeProduct, activeVariant?.unit_name || '')

    const stockAfterSale = activeProduct
        ? (activeProduct.stock ?? 0) - qty * getUnitMultiplier(activeVariant?.unit_name || '')
        : 0

    const liveTotalAmount = Math.round(qty * sellPrice * 100) / 100
    const liveTotalCost = Math.round(qty * buyPrice * 100) / 100
    const liveTotalProfit = Math.round(qty * (sellPrice - buyPrice) * 100) / 100

    // Effective Date Filter Resolution
    const { effectiveStartDate, effectiveEndDate, filterLabel } = useMemo(() => {
        const today = new Date()
        const todayStr = getLocalDateString(today)

        if (dateFilterType === 'all') {
            return { effectiveStartDate: null, effectiveEndDate: null, filterLabel: 'All time' }
        }

        if (dateFilterType === 'today') {
            return {
                effectiveStartDate: todayStr,
                effectiveEndDate: todayStr,
                filterLabel: `Today (${formatFriendlyDate(todayStr)})`
            }
        }

        if (dateFilterType === 'this_week') {
            const d = new Date(today)
            const dayOfWeek = d.getDay()
            const diff = d.getDate() - dayOfWeek + (dayOfWeek === 0 ? -6 : 1) // Monday
            const monday = new Date(d.setDate(diff))
            const mondayStr = getLocalDateString(monday)
            return {
                effectiveStartDate: mondayStr,
                effectiveEndDate: todayStr,
                filterLabel: `This week, from ${formatFriendlyDate(mondayStr)}`
            }
        }

        if (dateFilterType === 'this_month') {
            const y = today.getFullYear()
            const m = today.getMonth()
            const firstDayStr = `${y}-${String(m + 1).padStart(2, '0')}-01`
            const lastDay = new Date(y, m + 1, 0).getDate()
            const lastDayStr = `${y}-${String(m + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
            return {
                effectiveStartDate: firstDayStr,
                effectiveEndDate: lastDayStr,
                filterLabel: today.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
            }
        }

        if (dateFilterType === 'last_month') {
            const y = today.getMonth() === 0 ? today.getFullYear() - 1 : today.getFullYear()
            const m = today.getMonth() === 0 ? 11 : today.getMonth() - 1
            const firstDayStr = `${y}-${String(m + 1).padStart(2, '0')}-01`
            const lastDay = new Date(y, m + 1, 0).getDate()
            const lastDayStr = `${y}-${String(m + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
            const mDate = new Date(y, m, 1)
            return {
                effectiveStartDate: firstDayStr,
                effectiveEndDate: lastDayStr,
                filterLabel: mDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
            }
        }

        if (dateFilterType === 'by_month') {
            if (!selectedMonth) return { effectiveStartDate: null, effectiveEndDate: null, filterLabel: 'Choose a month' }
            const [y, m] = selectedMonth.split('-').map(Number)
            const firstDayStr = `${y}-${String(m).padStart(2, '0')}-01`
            const lastDay = new Date(y, m, 0).getDate()
            const lastDayStr = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
            return {
                effectiveStartDate: firstDayStr,
                effectiveEndDate: lastDayStr,
                filterLabel: formatFriendlyMonth(selectedMonth)
            }
        }

        if (dateFilterType === 'custom') {
            let label = 'Choose dates'
            if (startDate && endDate) {
                label = `${formatFriendlyDate(startDate)} – ${formatFriendlyDate(endDate)}`
            } else if (startDate) {
                label = `From ${formatFriendlyDate(startDate)}`
            } else if (endDate) {
                label = `Up to ${formatFriendlyDate(endDate)}`
            }
            return {
                effectiveStartDate: startDate || null,
                effectiveEndDate: endDate || null,
                filterLabel: label
            }
        }

        return { effectiveStartDate: null, effectiveEndDate: null, filterLabel: 'All time' }
    }, [dateFilterType, startDate, endDate, selectedMonth])

    // Filtered Transactions
    const filteredTransactions = useMemo(() => {
        if (!effectiveStartDate && !effectiveEndDate) {
            return transactions
        }
        return transactions.filter(tx => {
            const txDateStr = getLocalDateString(tx.date)
            if (!txDateStr) return false
            if (effectiveStartDate && txDateStr < effectiveStartDate) return false
            if (effectiveEndDate && txDateStr > effectiveEndDate) return false
            return true
        })
    }, [transactions, effectiveStartDate, effectiveEndDate])

    // Totals for filtered transactions (reflects selected period)
    const totalRevenue = useMemo(() => filteredTransactions.reduce((acc, t) => acc + t.totalAmount, 0), [filteredTransactions])
    const totalProfit = useMemo(() => filteredTransactions.reduce((acc, t) => acc + t.totalProfit, 0), [filteredTransactions])
    const totalSalesCount = filteredTransactions.length

    // All-time sales, to tell "no sales yet" from "no sales in this period"
    const allTimeSalesCount = transactions.length

    // Per-Product Analytics Breakdown (calculated for the filtered period)
    const productAnalytics: ProductAnalytics[] = useMemo(() => {
        const statsMap = new Map<string, { revenue: number; profit: number; salesCount: number; unitsSold: number }>()

        for (const p of products) {
            statsMap.set(p.name.toLowerCase().trim(), { revenue: 0, profit: 0, salesCount: 0, unitsSold: 0 })
        }

        for (const tx of filteredTransactions) {
            let pName = ''
            if (tx.items) {
                const match = tx.items.match(/^([^(:]+)/)
                pName = match ? match[1].trim() : tx.items.split(':')[0].trim()
            }
            if (!pName) pName = 'Other Items'

            const key = pName.toLowerCase().trim()
            const current = statsMap.get(key) || { revenue: 0, profit: 0, salesCount: 0, unitsSold: 0 }
            current.revenue += Number(tx.totalAmount) || 0
            current.profit += Number(tx.totalProfit) || 0
            current.salesCount += 1
            current.unitsSold += 1
            statsMap.set(key, current)
        }

        const analyticsList: ProductAnalytics[] = []
        statsMap.forEach((val, key) => {
            const matchedProd = products.find(p => p.name.toLowerCase().trim() === key)
            const displayName = matchedProd ? matchedProd.name : key.charAt(0).toUpperCase() + key.slice(1)

            if (val.salesCount > 0 || matchedProd) {
                analyticsList.push({
                    name: displayName,
                    revenue: val.revenue,
                    profit: val.profit,
                    salesCount: val.salesCount,
                    unitsSold: val.unitsSold,
                    revenuePercentage: totalRevenue > 0 ? (val.revenue / totalRevenue) * 100 : 0,
                    profitPercentage: totalProfit > 0 ? (val.profit / totalProfit) * 100 : 0
                })
            }
        })

        return analyticsList.sort((a, b) => b.revenue - a.revenue)
    }, [products, filteredTransactions, totalRevenue, totalProfit])

    // Inventory summary metrics
    const totalInventoryCapital = useMemo(() => {
        return products.reduce((acc, p) => acc + ((Number(p.stock) || 0) * (Number(p.cost_price) || 0)), 0)
    }, [products])


    // Delete Transaction (with automatic stock restoration accounting for portions)
    async function deleteTransaction(id: string) {
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) {
            setError("Authentication Required. Please log in to delete transactions.")
            return
        }

        const txToDelete = transactions.find(t => t.id === id)
        if (!confirm('Delete this sale and put its stock back?')) return

        try {
            const parsedId = isNaN(Number(id)) ? id : Number(id)
            const { error: delError } = await supabase.from('transactions').delete().eq('id', parsedId).select()
            if (delError) throw delError

            // Restore stock accounting for portion fraction (e.g. 1/4 Bag restores 0.25)
            let restoredMsg = ''
            if (txToDelete && txToDelete.items) {
                const match = txToDelete.items.match(/^([^(:]+)(?:\s*\((.*?)\))?:\s*([0-9.]+)/)
                if (match) {
                    const matchedName = match[1].trim()
                    const portionName = match[2] ? match[2].trim() : ''
                    const soldQty = Number(match[3]) || 0
                    const targetProduct = products.find(p => p.name.toLowerCase().trim() === matchedName.toLowerCase().trim())
                    
                    if (targetProduct && soldQty > 0) {
                        const multiplier = getUnitMultiplier(portionName)
                        const stockToRestore = soldQty * multiplier
                        const restoredStock = normalizeStock((targetProduct.stock || 0) + stockToRestore)
                        
                        await supabase.from('products').update({ stock: restoredStock }).eq('id', targetProduct.id)
                        setProducts(prev => prev.map(p => p.id === targetProduct.id ? { ...p, stock: restoredStock } : p))
                        restoredMsg = ` ${describeStock(targetProduct, stockToRestore)} put back into stock.`
                    }
                }
            }

            setTransactions(prev => prev.filter(t => t.id !== id))
            notify(`Sale deleted.${restoredMsg}`)
        } catch (err: any) {
            console.error('Delete transaction error:', err)
            notify(err.message || 'Failed to delete transaction.', 'error')
        }
    }

    // Submit Quick Record Sale (automatically reduces product inventory by portion fraction)
    async function handleRecordSale(e: React.FormEvent) {
        e.preventDefault()

        const { data: { user } } = await supabase.auth.getUser()
        if (!user) {
            setError("Authentication Required. Please log in to record sales.")
            return
        }

        if (!activeProduct || !activeVariant) {
            notify('Please select a valid product and portion unit.', 'error')
            return
        }

        if (sellingPrice === '' || sellPrice <= 0) {
            notify('Enter the selling price first.', 'error')
            return
        }

        if (qty <= 0) {
            notify('Enter how many you sold.', 'error')
            return
        }

        // Calculate exact stock portion to deduct (e.g. 1 of 1/4 Bag = 0.25 bags)
        const portionMultiplier = getUnitMultiplier(activeVariant.unit_name)
        const stockToDeduct = qty * portionMultiplier
        const currentStock = Number(activeProduct.stock) || 0

        setIsSubmitting(true)

        try {
            const itemsString = `${activeProduct.name} (${activeVariant.unit_name}): ${qty}`
            const saleTimestamp = toSaleTimestamp(transactionDate)

            // Insert strictly into available columns: user_id, date, items, total_amount, total_profit
            const payload: any = {
                user_id: user.id,
                date: saleTimestamp,
                items: itemsString,
                total_amount: liveTotalAmount,
                total_profit: liveTotalProfit,
            }

            const { data, error: txError } = await supabase.from('transactions').insert([payload]).select()
            if (txError) throw txError

            // Automatically decrement product stock in Supabase!
            const newRemainingStock = normalizeStock(currentStock - stockToDeduct)
            const { error: stockErr } = await supabase
                .from('products')
                .update({ stock: newRemainingStock })
                .eq('id', activeProduct.id)

            if (stockErr) {
                console.error('Failed to update product stock:', stockErr)
            }

            // Update local products state with the reduced stock
            if (!stockErr) {
                setProducts(prev => prev.map(p => p.id === activeProduct.id ? { ...p, stock: newRemainingStock } : p))
            }

            const newTxId = data && data[0] ? String(data[0].id) : Math.random().toString()

            const newTx: salesTransaction = {
                id: newTxId,
                date: saleTimestamp,
                items: itemsString,
                totalAmount: liveTotalAmount,
                totalProfit: liveTotalProfit,
            }

            setTransactions(prev => [newTx, ...prev])

            // Reset inputs for next sale: reset quantity to 1, clear selling price for seller to enter on next sale
            setQuantity(1)
            setSellingPrice('')

            if (stockErr) {
                notify(`Sale recorded, but the stock of ${activeProduct.name} could not be updated. Please correct it under Stock.`, 'error')
            } else {
                notify(`Sale recorded: ${describeSale(itemsString)}.`)
                if (data?.[0]) {
                    setUndoableSale({ transactionId: newTxId, productId: activeProduct.id, stockUsed: currentStock - newRemainingStock })
                }
            }
        } catch (err: any) {
            console.error('Record sale error:', err)
            notify(err.message || 'Failed to record sale.', 'error')
        } finally {
            setIsSubmitting(false)
        }
    }

    // Undo the sale that was just recorded and put back exactly the stock it used
    async function handleUndoSale() {
        if (!undoableSale) return
        const { transactionId, productId, stockUsed } = undoableSale
        setUndoableSale(null)

        try {
            const parsedId = isNaN(Number(transactionId)) ? transactionId : Number(transactionId)
            const { error: delError } = await supabase.from('transactions').delete().eq('id', parsedId)
            if (delError) throw delError
            setTransactions(prev => prev.filter(t => t.id !== transactionId))

            const product = products.find(p => p.id === productId)
            if (product) {
                const restoredStock = normalizeStock((product.stock || 0) + stockUsed)
                const { error: stockErr } = await supabase.from('products').update({ stock: restoredStock }).eq('id', productId)
                if (stockErr) {
                    notify(`Sale removed, but the stock of ${product.name} could not be put back. Please correct it under Stock.`, 'error')
                    return
                }
                setProducts(prev => prev.map(p => p.id === productId ? { ...p, stock: restoredStock } : p))
            }
            notify('Sale removed and stock put back.')
        } catch (err: any) {
            console.error('Undo sale error:', err)
            notify(err.message || 'The sale could not be undone.', 'error')
        }
    }

    // Quick Restock Handler
    async function handleQuickRestockSubmit(e: React.FormEvent) {
        e.preventDefault()
        if (!restockProduct) return
        const additional = Number(restockQuantity)
        if (isNaN(additional) || additional <= 0) {
            notify('Please enter a valid number of units/pieces to add.', 'error')
            return
        }

        setIsRestocking(true)
        try {
            const currentStock = Number(restockProduct.stock) || 0
            const updatedStock = normalizeStock(currentStock + additional)

            const { error: restockErr } = await supabase
                .from('products')
                .update({ stock: updatedStock })
                .eq('id', restockProduct.id)

            if (restockErr) throw restockErr

            setProducts(prev => prev.map(p => p.id === restockProduct.id ? { ...p, stock: updatedStock } : p))
            notify(`${restockProduct.name} restocked. You now have ${describeStock(restockProduct, updatedStock)}.`)
            setRestockProduct(null)
            setRestockQuantity('')
        } catch (err: any) {
            console.error('Restock error:', err)
            notify(err.message || 'Failed to update stock.', 'error')
        } finally {
            setIsRestocking(false)
        }
    }

    // Preset unit loaders for the Product Setup Modal
    function applyUnitPreset(type: 'bags' | 'weight' | 'pieces') {
        if (type === 'bags') {
            setUnitNames(['Full Bag', '1/2 Bag', '1/4 Bag', '2/12 bag', '1/12 Bag'])
        } else if (type === 'weight') {
            setUnitNames(['1 Kg', '1/2 Kg', '1/4 Kg'])
        } else if (type === 'pieces') {
            setUnitNames(['Full Pack', '1/2 Pack', 'Single Piece'])
        }
    }

    function addUnitRow() {
        setUnitNames(prev => [...prev, ''])
    }

    function removeUnitRow(index: number) {
        if (unitNames.length <= 1) {
            notify('A product must have at least one unit/portion.', 'error')
            return
        }
        setUnitNames(prev => prev.filter((_, i) => i !== index))
    }

    function updateUnitName(index: number, value: string) {
        setUnitNames(prev => prev.map((u, i) => i === index ? value : u))
    }

    // Save New or Edited Product & Cost Price (Seller will enter Selling Price per sale)
    async function handleSaveProduct(e: React.FormEvent) {
        e.preventDefault()

        const { data: { user } } = await supabase.auth.getUser()
        if (!user) {
            setError("Authentication Required. Please log in to manage products and stock.")
            setIsProductModalOpen(false)
            return
        }

        if (!newProductName.trim()) {
            notify('Please enter a product name (e.g. Rice, Fabric, Sugar).', 'error')
            return
        }

        const validUnits = unitNames.map(u => u.trim()).filter(u => u !== '')
        if (validUnits.length === 0) {
            notify('Please enter at least one unit or portion name.', 'error')
            return
        }

        const costPriceVal = Number(newCostPrice) || 0
        // The form shows stock to 2 decimals. If it wasn't changed, keep the exact amount.
        const isStockUnchanged = editingProduct && Number(newStock) === Math.round((editingProduct.stock || 0) * 100) / 100
        const stockVal = isStockUnchanged ? (editingProduct.stock || 0) : (Number(newStock) || 0)

        setIsSavingProduct(true)

        try {
            const unitsString = validUnits.join(' | ')
            const encodedName = `${newProductName.trim()} (${unitsString})`

            if (editingProduct) {
                // EDIT EXISTING PRODUCT
                const targetId = editingProduct.id

                const { error: prodUpdateErr } = await supabase
                    .from('products')
                    .update({ 
                        name: encodedName,
                        price: 0,
                        cost_price: costPriceVal,
                        stock: stockVal
                    })
                    .eq('id', targetId)

                if (prodUpdateErr) throw prodUpdateErr

                if (typeof window !== 'undefined') {
                    try {
                        localStorage.setItem(`veriscale_units_${targetId}`, JSON.stringify(validUnits))
                    } catch {}
                }

                const updatedVariants: ProductVariant[] = validUnits.map((unitName, idx) => ({
                    id: `${targetId}-v${idx}`,
                    product_id: targetId,
                    unit_name: unitName
                }))

                setProducts(prev => prev.map(p => {
                    if (p.id === targetId) {
                        return {
                            ...p,
                            name: newProductName.trim(),
                            cost_price: costPriceVal,
                            stock: stockVal,
                            variants: updatedVariants
                        }
                    }
                    return p
                }))

                notify(`${newProductName.trim()} updated.`)
            } else {
                // CREATE NEW PRODUCT
                const { data: prodData, error: prodErr } = await supabase
                    .from('products')
                    .insert([
                        {
                            name: encodedName,
                            user_id: user.id,
                            price: 0,
                            cost_price: costPriceVal,
                            stock: stockVal
                        }
                    ])
                    .select()

                if (prodErr) throw prodErr
                if (!prodData || !prodData[0]) throw new Error("Failed to create product record.")

                const createdProductId = String(prodData[0].id)

                if (typeof window !== 'undefined') {
                    try {
                        localStorage.setItem(`veriscale_units_${createdProductId}`, JSON.stringify(validUnits))
                    } catch {}
                }

                const createdVariants: ProductVariant[] = validUnits.map((unitName, idx) => ({
                    id: `${createdProductId}-v${idx}`,
                    product_id: createdProductId,
                    unit_name: unitName
                }))

                const newProductObj: Product = {
                    id: createdProductId,
                    name: newProductName.trim(),
                    cost_price: costPriceVal,
                    stock: stockVal,
                    variants: createdVariants
                }

                setProducts(prev => [newProductObj, ...prev])
                setSelectedProductId(createdProductId)
                setSellingPrice('')
                
                setSelectedVariantId(createdVariants[0]?.id || '')

                notify(`${newProductObj.name} added with ${describeStock(newProductObj, stockVal)}.`)
            }

            // Close modal & reset form
            setIsProductModalOpen(false)
            setEditingProduct(null)
            setNewProductName('')
            setNewCostPrice('')
            setNewStock('')
            setUnitNames(['Full Bag', '1/2 Bag', '1/4 Bag', '2/12 bag', '1/12 Bag'])
        } catch (err: any) {
            console.error('Failed to save product:', err)
            notify(err.message || 'Failed to save product.', 'error')
        } finally {
            setIsSavingProduct(false)
        }
    }

    if (loading) {
        return (
            <div className="mx-auto max-w-[1200px] space-y-6 px-4 py-7 sm:px-6" role="status">
                <span className="sr-only">Loading your records</span>
                <div className="h-8 w-56 rounded-lg bg-[#E1E5EC] motion-safe:animate-pulse" />
                <div className="h-28 rounded-xl border border-[#E1E5EC] bg-white motion-safe:animate-pulse" />
                <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)]">
                    <div className="h-[480px] rounded-xl border border-[#E1E5EC] bg-white motion-safe:animate-pulse" />
                    <div className="h-[480px] rounded-xl border border-[#E1E5EC] bg-white motion-safe:animate-pulse" />
                </div>
            </div>
        )
    }

    if (error) {
        const needsLogin = /log in|login|session|unauthorized|authentication/i.test(error)
        return (
            <div className="flex min-h-[70vh] items-center justify-center p-4">
                <div className="w-full max-w-md rounded-xl border border-[#E1E5EC] bg-white p-8">
                    <h1 className="text-xl font-semibold tracking-tight">{needsLogin ? 'Log in to see your shop' : 'Your records could not be loaded'}</h1>
                    <p className="mt-2 text-[#46526A]">
                        {needsLogin ? 'Your sales and stock are private to your account.' : `Check your internet connection and try again. (${error})`}
                    </p>
                    {needsLogin ? (
                        <Link href="/login" className={`${primaryButton} mt-6 w-full`}>Log in</Link>
                    ) : (
                        <button type="button" onClick={fetchData} className={`${primaryButton} mt-6 w-full`}>Try again</button>
                    )}
                </div>
            </div>
        )
    }

    const todayDate = getLocalDateString(new Date())
    const heading = dateFilterType === 'today'
        ? `Today, ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`
        : filterLabel
    const visibleSales = showAllSales ? filteredTransactions : filteredTransactions.slice(0, 6)
    const productsSold = productAnalytics.filter(item => item.salesCount > 0)

    const dialogError = notice?.tone === 'error' ? notice.text : undefined
    const newProductUnit = getSharedUnit({ id: '', name: '', variants: unitNames.map((unit_name, i) => ({ id: String(i), product_id: '', unit_name })) }) || 'unit'
    const sharedUnit = getSharedUnit(activeProduct)
    const hasSalePrice = sellPrice > 0 && qty > 0
    const isOverselling = stockAfterSale < -0.000001
    const portionWorking = activeVariant
        ? getUnitPortionLabel(activeVariant.unit_name).replace(/^Full Cost$|^Cost/, naira(activeProduct?.cost_price || 0)) + (qty > 1 ? ` × ${qty}` : '')
        : ''

    return (
        <main id="today" className="mx-auto flex max-w-[1200px] flex-col gap-6 px-4 pb-28 pt-6 sm:px-6 md:pb-12 md:pt-7">

            {/* Heading and period */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="text-2xl font-semibold leading-tight tracking-tight sm:text-[26px]">{heading}</h1>
                <div className="flex flex-wrap items-center gap-2">
                    {dateFilterType === 'by_month' && (
                        <div className="flex items-center gap-1">
                            <button type="button" onClick={() => stepMonth(-1)} aria-label="Previous month" className={iconButton}><ChevronLeft className="h-5 w-5" /></button>
                            <input type="month" aria-label="Month" value={selectedMonth} onChange={(e) => setSelectedMonth(e.target.value)} className={inlineField} />
                            <button type="button" onClick={() => stepMonth(1)} aria-label="Next month" className={iconButton}><ChevronRight className="h-5 w-5" /></button>
                        </div>
                    )}
                    {dateFilterType === 'custom' && (
                        <div className="flex flex-wrap items-center gap-2">
                            <input type="date" aria-label="From" value={startDate} max={endDate || undefined} onChange={(e) => setStartDate(e.target.value)} className={inlineField} />
                            <span className="text-[#56627A]">to</span>
                            <input type="date" aria-label="To" value={endDate} min={startDate || undefined} onChange={(e) => setEndDate(e.target.value)} className={inlineField} />
                        </div>
                    )}
                    <label htmlFor="period" className="text-[#56627A]">Show</label>
                    <select id="period" value={dateFilterType} onChange={(e) => { setDateFilterType(e.target.value as DateFilterType); setShowAllSales(false) }} className={inlineField}>
                        <option value="today">Today</option>
                        <option value="this_week">This week</option>
                        <option value="this_month">This month</option>
                        <option value="last_month">Last month</option>
                        <option value="by_month">Choose a month</option>
                        <option value="custom">Choose dates</option>
                        <option value="all">All time</option>
                    </select>
                </div>
            </div>

            <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)]">

                {/* Totals: first on a computer, below the sale form on a phone */}
                <section aria-label={`Totals: ${heading}`} className="order-2 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-[#E1E5EC] bg-[#E1E5EC] lg:order-1 lg:col-span-2 lg:grid-cols-4">
                    <Total label="Sales" value={naira(totalRevenue)} note={`${totalSalesCount} ${totalSalesCount === 1 ? 'sale' : 'sales'}`} />
                    <Total label="Goods cost" value={naira(totalRevenue - totalProfit)} />
                    <Total label="Profit on sales" value={naira(totalProfit)} note="Before rent and transport" valueClass={totalProfit < 0 ? 'text-[#A8200D]' : 'text-[#0A6B43]'} />
                    <Total label="Money in stock" value={naira(totalInventoryCapital)} note={`${products.length} ${products.length === 1 ? 'product' : 'products'}`} />
                </section>

                {/* Record a sale */}
                <section aria-labelledby="sell-heading" className="order-1 rounded-xl border border-[#C9D0DC] bg-white p-4 sm:p-6 lg:order-2">
                    <h2 id="sell-heading" className="text-xl font-semibold tracking-tight">Record a sale</h2>

                    {products.length === 0 ? (
                        <div className="mt-3">
                            <p className="text-[#46526A]">Add the first thing you sell, with what you paid for it and how many you have. Then you can record sales here.</p>
                            <button type="button" onClick={handleOpenCreateModal} className={`${primaryButton} mt-5 w-full`}>Add your first product</button>
                        </div>
                    ) : (
                        <form onSubmit={handleRecordSale} noValidate className="mt-5 flex flex-col gap-5">
                            <div className="flex flex-col gap-1.5">
                                <div className="flex justify-between gap-3">
                                    <label htmlFor="sale-product" className="font-medium">Product</label>
                                    <span className="text-[#56627A]">{describeStock(activeProduct, activeProduct?.stock)} left</span>
                                </div>
                                <select id="sale-product" value={selectedProductId} onChange={(e) => handleProductChange(e.target.value)} className={field}>
                                    {products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                                </select>
                            </div>

                            <fieldset>
                                <legend className="font-medium">{sharedUnit ? `How much of a ${sharedUnit}?` : 'Which size?'}</legend>
                                <div className={`mt-1.5 grid gap-2 ${sharedUnit ? 'grid-cols-[repeat(auto-fit,minmax(56px,1fr))]' : 'grid-cols-[repeat(auto-fit,minmax(110px,1fr))]'}`}>
                                    {activeProduct?.variants?.map(v => {
                                        const isSelected = v.id === activeVariant?.id
                                        const label = sharedUnit ? v.unit_name.trim().replace(/\s*\S+$/, '') || v.unit_name : v.unit_name
                                        return (
                                            <button
                                                key={v.id}
                                                type="button"
                                                aria-pressed={isSelected}
                                                aria-label={v.unit_name}
                                                onClick={() => handleVariantChange(v.id)}
                                                className={`min-h-12 cursor-pointer rounded-lg border px-2 font-medium transition-colors ${isSelected ? 'border-[#3730A3] bg-[#3730A3] text-white' : 'border-[#C9D0DC] bg-white hover:border-[#3730A3]'}`}
                                            >
                                                {label}
                                            </button>
                                        )
                                    })}
                                </div>
                            </fieldset>

                            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] gap-3">
                                <div className="flex flex-col gap-1.5">
                                    <label htmlFor="sale-quantity" className="font-medium">How many?</label>
                                    <input id="sale-quantity" type="number" inputMode="numeric" min="1" value={quantity} onChange={(e) => setQuantity(e.target.value === '' ? '' : Number(e.target.value))} className={field} />
                                </div>
                                <div className="flex flex-col gap-1.5">
                                    <label htmlFor="sale-price" className="font-medium">Selling price each (₦)</label>
                                    <input id="sale-price" type="number" inputMode="decimal" min="0" step="any" value={sellingPrice} onChange={(e) => setSellingPrice(e.target.value === '' ? '' : Number(e.target.value))} className={field} />
                                </div>
                            </div>

                            <div className="flex items-center justify-between gap-3">
                                <label htmlFor="sale-date" className="text-[#46526A]">Date of sale</label>
                                <input id="sale-date" type="date" value={transactionDate || todayDate} max={todayDate} onChange={(e) => setTransactionDate(e.target.value === todayDate ? '' : e.target.value)} className={inlineField} />
                            </div>

                            <dl className="flex flex-col gap-2 border-t border-[#E1E5EC] pt-4">
                                <Line label="Customer pays" value={naira(liveTotalAmount)} />
                                <Line label={`Cost: ${portionWorking}`} value={naira(liveTotalCost)} />
                                <Line
                                    strong
                                    label={hasSalePrice && liveTotalProfit < 0 ? 'Loss' : 'Profit'}
                                    value={hasSalePrice ? naira(liveTotalProfit) : 'Enter a price'}
                                    valueClass={!hasSalePrice ? 'text-[#56627A]' : liveTotalProfit < 0 ? 'text-[#A8200D]' : 'text-[#0A6B43]'}
                                />
                            </dl>
                            <p className={`-mt-2 text-sm ${isOverselling ? 'font-medium text-[#7A4B00]' : 'text-[#56627A]'}`}>
                                {isOverselling
                                    ? `This is more than the ${describeStock(activeProduct, activeProduct?.stock)} you have recorded. You can still save it, then correct your stock.`
                                    : `${describeStock(activeProduct, normalizeStock(stockAfterSale))} left after this sale`}
                            </p>

                            <button type="submit" disabled={isSubmitting} className={`${primaryButton} min-h-13 w-full text-base`}>
                                {isSubmitting ? 'Recording…' : 'Record sale'}
                            </button>
                        </form>
                    )}
                </section>

                <div className="order-3 flex min-w-0 flex-col gap-6">

                    {/* Sales */}
                    <section id="sales" aria-labelledby="sales-heading" className={panel}>
                        <div className="flex min-h-11 items-center justify-between gap-3">
                            <h2 id="sales-heading" className="text-lg font-semibold tracking-tight">Sales</h2>
                            {filteredTransactions.length > 6 && (
                                <button type="button" onClick={() => setShowAllSales(!showAllSales)} className={textButton}>
                                    {showAllSales ? 'Show fewer' : `See all ${filteredTransactions.length}`}
                                </button>
                            )}
                        </div>

                        {filteredTransactions.length === 0 ? (
                            <div className="pb-4 text-[#46526A]">
                                <p>{allTimeSalesCount === 0 ? 'No sales yet. The first one you record will show here.' : dateFilterType === 'today' ? 'No sales recorded today yet.' : 'No sales in this period.'}</p>
                                {allTimeSalesCount > 0 && <button type="button" onClick={() => setDateFilterType('all')} className={textButton}>Show all sales</button>}
                            </div>
                        ) : (
                            <table className="w-full border-separate border-spacing-0">
                                <thead>
                                    <tr className="text-[#56627A]">
                                        <th scope="col" className="py-2 text-left font-normal">Sold</th>
                                        <th scope="col" className="hidden py-2 pl-3 text-left font-normal sm:table-cell">When</th>
                                        <th scope="col" className="py-2 pl-3 text-right font-normal">Customer paid</th>
                                        <th scope="col" className="py-2 pl-3 text-right font-normal">Profit</th>
                                        <th scope="col" className="py-2"><span className="sr-only">Change</span></th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {visibleSales.map(tx => (
                                        <tr key={tx.id} className="*:border-t *:border-[#E6E9EF]">
                                            <th scope="row" className="py-2 text-left font-medium">
                                                {describeSale(tx.items)}
                                                <span className="block text-sm font-normal text-[#56627A] sm:hidden">{describeWhen(tx.date)}</span>
                                            </th>
                                            <td className="hidden whitespace-nowrap py-2 pl-3 text-[#56627A] sm:table-cell">{describeWhen(tx.date)}</td>
                                            <td className="py-2 pl-3 text-right">{naira(tx.totalAmount)}</td>
                                            <td className={`py-2 pl-3 text-right ${tx.totalProfit < 0 ? 'text-[#A8200D]' : 'text-[#0A6B43]'}`}>{naira(tx.totalProfit)}</td>
                                            <td className="py-0 pl-2 text-right">
                                                <button type="button" onClick={() => handleOpenEditTransaction(tx)} aria-label={`Edit sale: ${describeSale(tx.items)}`} className={textButton}>Edit</button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        )}

                        {productsSold.length > 1 && (
                            <details className="border-t border-[#E6E9EF]">
                                <summary className="min-h-11 cursor-pointer py-2.5 font-medium text-[#3730A3]">Sales and profit by product</summary>
                                <ul className="pb-3">
                                    {productsSold.map(item => (
                                        <li key={item.name} className="flex flex-wrap justify-between gap-x-4 border-t border-[#E6E9EF] py-2.5">
                                            <span className="font-medium">{item.name}</span>
                                            <span>{naira(item.revenue)} <span className={item.profit < 0 ? 'text-[#A8200D]' : 'text-[#0A6B43]'}>({naira(item.profit)} {item.profit < 0 ? 'loss' : 'profit'})</span></span>
                                        </li>
                                    ))}
                                </ul>
                            </details>
                        )}
                    </section>

                    {/* Stock */}
                    <section id="stock" aria-labelledby="stock-heading" className={panel}>
                        <div className="flex min-h-11 items-center justify-between gap-3">
                            <h2 id="stock-heading" className="text-lg font-semibold tracking-tight">Stock</h2>
                            <button type="button" onClick={handleOpenCreateModal} className={secondaryButton}><Plus className="h-4 w-4" aria-hidden="true" />Add product</button>
                        </div>

                        {products.length === 0 ? (
                            <p className="py-3 text-[#46526A]">Your products and how many you have left will show here.</p>
                        ) : (
                            <table className="mt-1 w-full border-separate border-spacing-0">
                                <thead>
                                    <tr className="text-[#56627A]">
                                        <th scope="col" className="py-2 text-left font-normal">Product</th>
                                        <th scope="col" className="hidden py-2 pl-3 text-left font-normal sm:table-cell">Cost of one</th>
                                        <th scope="col" className="py-2 pl-3 text-left font-normal">Left</th>
                                        <th scope="col" className="py-2"><span className="sr-only">Change</span></th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {products.map(p => {
                                        const stockQty = Number(p.stock) || 0
                                        return (
                                            <tr key={p.id} className="*:border-t *:border-[#E6E9EF]">
                                                <th scope="row" className="py-1.5 text-left font-medium">
                                                    {p.name}
                                                    <span className="block text-sm font-normal text-[#56627A] sm:hidden">{naira(p.cost_price || 0)} each</span>
                                                </th>
                                                <td className="hidden py-1.5 pl-3 text-[#56627A] sm:table-cell">{naira(p.cost_price || 0)}</td>
                                                <td className="py-1.5 pl-3">
                                                    <span className="flex flex-wrap items-center gap-x-2.5">
                                                        {describeStock(p, stockQty)}
                                                        {stockQty <= 5 && <span className="rounded-md bg-[#FDF0D5] px-2 py-0.5 text-sm font-medium text-[#7A4B00]">{stockQty <= 0 ? 'Finished' : 'Low'}</span>}
                                                    </span>
                                                </td>
                                                <td className="whitespace-nowrap py-1.5 pl-2 text-right">
                                                    <button type="button" onClick={() => handleOpenRestockModal(p)} aria-label={`Restock ${p.name}`} className={textButton}>Restock</button>
                                                    <button type="button" onClick={() => handleOpenEditModal(p)} aria-label={`Edit ${p.name}`} className={`${textButton} ml-3`}>Edit</button>
                                                </td>
                                            </tr>
                                        )
                                    })}
                                </tbody>
                            </table>
                        )}
                    </section>
                </div>
            </div>

            {/* Add or edit a product */}
            {isProductModalOpen && (
                <Dialog title={editingProduct ? `Edit ${editingProduct.name}` : 'Add a product'} error={dialogError} onClose={closeProductDialog}>
                    <form onSubmit={handleSaveProduct} className="flex flex-col gap-5">
                        <div className="flex flex-col gap-1.5">
                            <label htmlFor="product-name" className="font-medium">Product name</label>
                            <input id="product-name" type="text" required placeholder="Rice" value={newProductName} onChange={(e) => setNewProductName(e.target.value)} className={field} />
                        </div>
                        <div className="grid gap-5 sm:grid-cols-2 sm:gap-3">
                            <div className="flex flex-col gap-1.5">
                                <label htmlFor="product-cost" className="font-medium">What one full {newProductUnit} cost you (₦)</label>
                                <input id="product-cost" type="number" inputMode="decimal" min="0" step="any" required placeholder="80000" value={newCostPrice} onChange={(e) => setNewCostPrice(e.target.value === '' ? '' : Number(e.target.value))} className={field} />
                            </div>
                            <div className="flex flex-col gap-1.5 sm:justify-end">
                                <label htmlFor="product-stock" className="font-medium">How many you have now</label>
                                <input id="product-stock" type="number" inputMode="decimal" min="0" step="any" required placeholder="50" value={newStock} onChange={(e) => setNewStock(e.target.value === '' ? '' : Number(e.target.value))} className={field} />
                            </div>
                        </div>

                        <fieldset>
                            <legend className="font-medium">How do you sell it?</legend>
                            <div className="mt-1.5 flex flex-wrap gap-2">
                                <button type="button" onClick={() => applyUnitPreset('bags')} className={secondaryButton}>Parts of a bag</button>
                                <button type="button" onClick={() => applyUnitPreset('weight')} className={secondaryButton}>Kilos</button>
                                <button type="button" onClick={() => applyUnitPreset('pieces')} className={secondaryButton}>Packs</button>
                            </div>
                            <ul className="mt-3 flex flex-col gap-2">
                                {unitNames.map((unit, idx) => (
                                    <li key={idx} className="flex items-center gap-2">
                                        <input type="text" required aria-label={`Portion ${idx + 1}`} placeholder="1/2 Bag" value={unit} onChange={(e) => updateUnitName(idx, e.target.value)} className={field} />
                                        <span className="w-28 shrink-0 text-right text-[#46526A]">{Number(newCostPrice) > 0 && unit.trim() ? naira(Math.round(Number(newCostPrice) * getUnitMultiplier(unit) * 100) / 100) : ''}</span>
                                        <button type="button" onClick={() => removeUnitRow(idx)} aria-label={`Remove ${unit || `portion ${idx + 1}`}`} className={iconButton}><Trash2 className="h-4 w-4" /></button>
                                    </li>
                                ))}
                            </ul>
                            <div className="flex flex-wrap items-center justify-between gap-x-4">
                                <button type="button" onClick={addUnitRow} className={textButton}>Add another portion</button>
                                {Number(newCostPrice) > 0 && <span className="text-sm text-[#56627A]">The amount beside each portion is what it costs you.</span>}
                            </div>
                        </fieldset>

                        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E1E5EC] pt-4">
                            {editingProduct ? (
                                <button type="button" onClick={() => { const prod = editingProduct; closeProductDialog(); handleDeleteProduct(prod.id, prod.name) }} className={dangerButton}>Delete product</button>
                            ) : <span />}
                            <div className="flex gap-2">
                                <button type="button" onClick={closeProductDialog} className={secondaryButton}>Cancel</button>
                                <button type="submit" disabled={isSavingProduct} className={primaryButton}>{isSavingProduct ? 'Saving…' : editingProduct ? 'Save changes' : 'Add product'}</button>
                            </div>
                        </div>
                    </form>
                </Dialog>
            )}

            {/* Restock */}
            {restockProduct && (
                <Dialog title={`Restock ${restockProduct.name}`} error={dialogError} onClose={closeRestockDialog}>
                    <form onSubmit={handleQuickRestockSubmit} className="flex flex-col gap-5">
                        <p className="text-[#46526A]">You have {describeStock(restockProduct, restockProduct.stock)}, at {naira(restockProduct.cost_price || 0)} each.</p>
                        <div className="flex flex-col gap-1.5">
                            <label htmlFor="restock-quantity" className="font-medium">How many did you buy?</label>
                            <input id="restock-quantity" type="number" inputMode="decimal" min="0" step="any" required autoFocus value={restockQuantity} onChange={(e) => setRestockQuantity(e.target.value === '' ? '' : Number(e.target.value))} className={field} />
                            <span className="min-h-6 text-[#46526A]">{Number(restockQuantity) > 0 && `You will have ${describeStock(restockProduct, (restockProduct.stock ?? 0) + Number(restockQuantity))}.`}</span>
                        </div>
                        <div className="flex justify-end gap-2 border-t border-[#E1E5EC] pt-4">
                            <button type="button" onClick={closeRestockDialog} className={secondaryButton}>Cancel</button>
                            <button type="submit" disabled={isRestocking} className={primaryButton}>{isRestocking ? 'Saving…' : 'Add to stock'}</button>
                        </div>
                    </form>
                </Dialog>
            )}

            {/* Edit a sale */}
            {editingTransaction && (
                <Dialog title="Edit sale" error={dialogError} onClose={() => setEditingTransaction(null)}>
                    <form onSubmit={handleUpdateTransaction} className="flex flex-col gap-5">
                        <div className="grid grid-cols-2 gap-3">
                            <div className="flex flex-col gap-1.5">
                                <label htmlFor="edit-product" className="font-medium">Product</label>
                                <select id="edit-product" value={editTxProductId} onChange={(e) => handleEditTxProductChange(e.target.value)} className={field}>
                                    {products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                                </select>
                            </div>
                            <div className="flex flex-col gap-1.5">
                                <label htmlFor="edit-portion" className="font-medium">Portion</label>
                                <select id="edit-portion" value={editTxVariantId} onChange={(e) => handleEditTxVariantChange(e.target.value)} className={field}>
                                    {activeEditProduct?.variants?.map(v => <option key={v.id} value={v.id}>{v.unit_name}</option>)}
                                </select>
                            </div>
                            <div className="flex flex-col gap-1.5">
                                <label htmlFor="edit-cost" className="font-medium">Cost each (₦)</label>
                                <input id="edit-cost" type="number" inputMode="decimal" min="0" step="any" value={editTxCostPrice} onChange={(e) => setEditTxCostPrice(e.target.value === '' ? '' : Number(e.target.value))} className={field} />
                            </div>
                            <div className="flex flex-col gap-1.5">
                                <label htmlFor="edit-price" className="font-medium">Sold for, each (₦)</label>
                                <input id="edit-price" type="number" inputMode="decimal" min="0" step="any" required value={editTxSellingPrice} onChange={(e) => setEditTxSellingPrice(e.target.value === '' ? '' : Number(e.target.value))} className={field} />
                            </div>
                            <div className="flex flex-col gap-1.5">
                                <label htmlFor="edit-quantity" className="font-medium">How many?</label>
                                <input id="edit-quantity" type="number" inputMode="numeric" min="1" required value={editTxQuantity} onChange={(e) => setEditTxQuantity(e.target.value === '' ? '' : Number(e.target.value))} className={field} />
                            </div>
                            <div className="flex flex-col gap-1.5">
                                <label htmlFor="edit-date" className="font-medium">Date of sale</label>
                                <input id="edit-date" type="date" required max={todayDate} value={editTxDate} onChange={(e) => setEditTxDate(e.target.value)} className={field} />
                            </div>
                        </div>

                        <dl className="flex flex-col gap-2 border-t border-[#E1E5EC] pt-4">
                            <Line label="Customer paid" value={naira(editLiveTotalAmount)} />
                            <Line label="Cost" value={naira(editLiveTotalCost)} />
                            <Line strong label={editLiveTotalProfit < 0 ? 'Loss' : 'Profit'} value={naira(editLiveTotalProfit)} valueClass={editLiveTotalProfit < 0 ? 'text-[#A8200D]' : 'text-[#0A6B43]'} />
                        </dl>

                        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E1E5EC] pt-4">
                            <button type="button" onClick={() => { const id = editingTransaction.id; setEditingTransaction(null); deleteTransaction(id) }} className={dangerButton}>Delete sale</button>
                            <div className="flex gap-2">
                                <button type="button" onClick={() => setEditingTransaction(null)} className={secondaryButton}>Cancel</button>
                                <button type="submit" disabled={isSavingTx} className={primaryButton}>{isSavingTx ? 'Saving…' : 'Save changes'}</button>
                            </div>
                        </div>
                    </form>
                </Dialog>
            )}

            {/* Messages, with undo after a sale */}
            <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex justify-center px-4 md:bottom-6">
                {notice && (
                    <div className={`pointer-events-auto flex min-h-12 w-full max-w-md items-center gap-2 rounded-xl py-1 pl-4 pr-1 text-white shadow-lg ${notice.tone === 'error' ? 'bg-[#A8200D]' : 'bg-[#0F1B33]'}`}>
                        <span className="grow py-2">{notice.text}</span>
                        {undoableSale && <button type="button" onClick={handleUndoSale} className="min-h-11 cursor-pointer rounded-lg px-3 font-semibold underline underline-offset-4">Undo</button>}
                        <button type="button" onClick={() => { setNotice(null); setUndoableSale(null) }} aria-label="Close message" className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg"><X className="h-5 w-5" /></button>
                    </div>
                )}
            </div>
        </main>
    )
}

// Shared styles
const panel = 'scroll-mt-20 rounded-xl border border-[#E1E5EC] bg-white px-4 pb-2 pt-3 sm:px-6 sm:pt-4'
const inlineField = 'h-12 min-w-0 rounded-lg border border-[#C9D0DC] bg-white px-3 text-base text-[#0F1B33] placeholder:text-[#6B768C]'
const field = `${inlineField} w-full`
const button = 'inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg px-4 font-medium transition-colors disabled:cursor-wait disabled:opacity-60'
const primaryButton = `${button} bg-[#3730A3] font-semibold text-white hover:bg-[#2E2888]`
const secondaryButton = `${button} border border-[#C9D0DC] bg-white hover:border-[#3730A3]`
const dangerButton = `${button} -ml-3 px-3 text-[#A8200D] hover:bg-[#FCEDEA]`
const textButton = 'min-h-11 cursor-pointer font-medium text-[#3730A3] hover:underline'
const iconButton = 'flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[#46526A] hover:bg-[#EEF0FB]'

function Total({ label, value, note, valueClass = '' }: { label: string; value: string; note?: string; valueClass?: string }) {
    return (
        <div className="bg-white px-4 py-3 sm:px-5 sm:py-4">
            <div className="text-[#56627A]">{label}</div>
            <div className={`text-xl font-semibold tracking-tight sm:text-2xl ${valueClass}`}>{value}</div>
            {note && <div className="text-sm text-[#56627A]">{note}</div>}
        </div>
    )
}

// One line of working, like a receipt: label ........ amount
function Line({ label, value, valueClass = '', strong = false }: { label: string; value: string; valueClass?: string; strong?: boolean }) {
    return (
        <div className={`flex items-baseline gap-2 ${strong ? 'text-lg font-semibold' : ''}`}>
            <dt className={strong ? '' : 'text-[#46526A]'}>{label}</dt>
            <span aria-hidden="true" className="min-w-4 grow border-b border-dotted border-[#A9B3C4]" />
            <dd className={valueClass}>{value}</dd>
        </div>
    )
}

function Dialog({ title, error, onClose, children }: { title: string; error?: string; onClose: () => void; children: ReactNode }) {
    const ref = useRef<HTMLDialogElement>(null)

    // The browser's own dialog keeps keyboard focus inside and closes with Escape
    useEffect(() => {
        const dialog = ref.current
        if (dialog && !dialog.open) dialog.showModal()
    }, [])

    return (
        <dialog ref={ref} onCancel={(e) => { e.preventDefault(); onClose() }} aria-label={title} className="m-auto max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-lg overflow-y-auto rounded-xl bg-white p-4 text-[#0F1B33] backdrop:bg-[#0F1B33]/50 sm:p-6">
            <div className="mb-4 flex items-center justify-between gap-3">
                <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
                <button type="button" onClick={onClose} aria-label="Close" className={`${iconButton} -mr-2`}><X className="h-5 w-5" /></button>
            </div>
            {error && <p role="alert" className="mb-4 rounded-lg bg-[#FCEDEA] px-4 py-3 text-[#8A1A0A]">{error}</p>}
            {children}
        </dialog>
    )
}
