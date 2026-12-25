'use client'

import { supabase } from "@/libs/supabase"
import { Product, ProductVariant, salesTransaction, ProductAnalytics } from "@/types"
import { useEffect, useState, useMemo, useCallback, useRef} from "react"
import { 
    MoreVertical, 
    Trash2, 
    Plus, 
    Pencil,
    ChevronDown, 
    ChevronUp, 
    Calculator, 
    AlertCircle, 
    CheckCircle2, 
    X, 
    TrendingUp, 
    DollarSign, 
    ShoppingBag, 
    Boxes,
    Calendar,
    Filter,
    RotateCcw,
    ChevronLeft,
    ChevronRight,
    CalendarRange,
    PackagePlus,
    Archive,
    Check,
    AlertTriangle,
    Layers,
    Warehouse,
    Tag
} from "lucide-react"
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

// Format friendly date like "Oct 19, 2026"
function formatFriendlyDate(dateStr: string): string {
    if (!dateStr) return ''
    const parts = dateStr.split('-').map(Number)
    if (parts.length !== 3 || parts.some(isNaN)) return dateStr
    const [y, m, d] = parts
    const date = new Date(y, m - 1, d)
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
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
    const [costPrice, setCostPrice] = useState<number | ''>('')
    const [quantity, setQuantity] = useState<number | ''>(1)
    const [transactionDate, setTransactionDate] = useState<string>(new Date().toISOString().split('T')[0])
    const [isSubmitting, setIsSubmitting] = useState<boolean>(false)
    const [activeDropdown, setActiveDropdown] = useState<{ type: 'transaction', id: string } | null>(null)

    // Breakdown Accordion States for Metric Cards
    const [showRevenueBreakdown, setShowRevenueBreakdown] = useState<boolean>(false)
    const [showProfitBreakdown, setShowProfitBreakdown] = useState<boolean>(false)

    // Date Filtering & Sequence State
    const [dateFilterType, setDateFilterType] = useState<DateFilterType>('all')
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

    const setTodayMonth = () => {
        const d = new Date()
        setSelectedMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)
        setDateFilterType('by_month')
    }

    const resetFilter = () => {
        setDateFilterType('all')
        setStartDate('')
        setEndDate('')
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
                
                // Auto-select first product & calculate cost price based on its unit portion
                const firstProd = formattedProducts[0]
                setSelectedProductId(firstProd.id)
                setSellingPrice('') // The seller enters the selling price themselves
                
                if (firstProd.variants && firstProd.variants.length > 0) {
                    const firstVar = firstProd.variants[0]
                    setSelectedVariantId(firstVar.id)
                    const multiplier = getUnitMultiplier(firstVar.unit_name)
                    const calculatedCost = Math.round((firstProd.cost_price || 0) * multiplier * 100) / 100
                    setCostPrice(calculatedCost > 0 ? calculatedCost : '')
                } else {
                    setSelectedVariantId('')
                    setCostPrice(firstProd.cost_price && firstProd.cost_price > 0 ? firstProd.cost_price : '')
                }
            } else {
                // User has no products yet
                setProducts([])
                setSelectedProductId('')
                setSelectedVariantId('')
                setSellingPrice('')
                setCostPrice('')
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

    // When product selection changes, select its first variant and divide cost price accordingly
    function handleProductChange(newProdId: string) {
        if (newProdId === '__ADD_NEW__') {
            handleOpenCreateModal()
            return
        }
        setSelectedProductId(newProdId)
        setSellingPrice('') // Seller inputs selling price per sale

        const prod = products.find(p => p.id === newProdId)
        if (prod) {
            if (prod.variants && prod.variants.length > 0) {
                const firstVar = prod.variants[0]
                setSelectedVariantId(firstVar.id)
                // When "1/2 Bag" or "1/4 Bag" is selected, divide the cost price!
                const multiplier = getUnitMultiplier(firstVar.unit_name)
                const calculatedCost = Math.round((prod.cost_price || 0) * multiplier * 100) / 100
                setCostPrice(calculatedCost > 0 ? calculatedCost : '')
            } else {
                setSelectedVariantId('')
                setCostPrice(prod.cost_price && prod.cost_price > 0 ? prod.cost_price : '')
            }
        } else {
            setSelectedVariantId('')
            setSellingPrice('')
            setCostPrice('')
        }
    }

    // When unit/portion changes (e.g. Full Bag -> 1/2 Bag -> 1/4 Bag), divide the cost price automatically!
    function handleVariantChange(newVarId: string) {
        setSelectedVariantId(newVarId)
        if (!activeProduct) return

        const variant = activeProduct.variants?.find(v => v.id === newVarId)
        if (variant) {
            const multiplier = getUnitMultiplier(variant.unit_name)
            // e.g. Full Bag (mult = 1) -> stays the same
            // e.g. 1/2 Bag (mult = 0.5) -> divides cost by 2
            // e.g. 1/4 Bag (mult = 0.25) -> divides cost by 4
            const calculatedCost = Math.round((activeProduct.cost_price || 0) * multiplier * 100) / 100
            setCostPrice(calculatedCost > 0 ? calculatedCost : '')
        }
    }

    // Modal open handlers
    async function handleOpenCreateModal() {
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) {
            setError("Authentication Required. Please log in to add products.")
            return
        }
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
        setEditingProduct(prod)
        setNewProductName(prod.name)
        setNewCostPrice(prod.cost_price !== undefined ? prod.cost_price : '')
        setNewStock(prod.stock !== undefined ? prod.stock : '')
        const existingUnits = prod.variants && prod.variants.length > 0 
            ? prod.variants.map(v => v.unit_name) 
            : ['Full Bag', '1/2 Bag', '1/4 Bag', '2/12 bag', '1/12 Bag']
        setUnitNames(existingUnits)
        setIsProductModalOpen(true)
    }

    function handleOpenRestockModal(prod: Product) {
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

        const txDateStr = getLocalDateString(tx.date) || new Date().toISOString().split('T')[0]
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
            alert('Please select a valid product and portion unit.')
            return
        }

        if (editTxSellingPrice === '' || editLiveSellPrice <= 0) {
            alert('Please enter a valid selling price.')
            return
        }

        if (editLiveQty <= 0) {
            alert('Please specify a quantity greater than zero.')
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
                const updatedStock = Math.max(0, Math.round(((activeEditProduct.stock || 0) + stockDifference) * 100) / 100)

                await supabase
                    .from('products')
                    .update({ stock: updatedStock })
                    .eq('id', activeEditProduct.id)

                setProducts(prev => prev.map(p => p.id === activeEditProduct.id ? { ...p, stock: updatedStock } : p))
            } else {
                // Product changed!
                // Restore stock to old product if it exists
                if (oldProduct) {
                    const restoredOldStock = Math.round(((oldProduct.stock || 0) + oldStockUsed) * 100) / 100
                    await supabase
                        .from('products')
                        .update({ stock: restoredOldStock })
                        .eq('id', oldProduct.id)

                    setProducts(prev => prev.map(p => p.id === oldProduct.id ? { ...p, stock: restoredOldStock } : p))
                }

                // Deduct stock from new product
                const newProductStock = Math.max(0, Math.round(((activeEditProduct.stock || 0) - newStockUsed) * 100) / 100)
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
            alert('Transaction record updated successfully!')
        } catch (err: any) {
            console.error('Update transaction error:', err)
            alert(err.message || 'Failed to update transaction.')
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

        if (!confirm(`Are you sure you want to delete "${prodName}" and all its defined units?`)) return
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

            alert(`"${prodName}" deleted successfully.`)
        } catch (err: any) {
            console.error('Delete product error:', err)
            alert(err.message || `Failed to delete "${prodName}".`)
        }
    }

    // Live Calculations
    const qty = typeof quantity === 'number' ? quantity : (Number(quantity) || 0)
    const sellPrice = typeof sellingPrice === 'number' ? sellingPrice : (Number(sellingPrice) || 0)
    const buyPrice = typeof costPrice === 'number' ? costPrice : (Number(costPrice) || 0)

    const liveTotalAmount = Math.round(qty * sellPrice * 100) / 100
    const liveTotalProfit = Math.round(qty * (sellPrice - buyPrice) * 100) / 100

    // Effective Date Filter Resolution
    const { effectiveStartDate, effectiveEndDate, filterLabel } = useMemo(() => {
        const today = new Date()
        const todayStr = getLocalDateString(today)

        if (dateFilterType === 'all') {
            return { effectiveStartDate: null, effectiveEndDate: null, filterLabel: 'All Time' }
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
                filterLabel: `This Week (${formatFriendlyDate(mondayStr)} – ${formatFriendlyDate(todayStr)})`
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
                filterLabel: `This Month (${today.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })})`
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
                filterLabel: `Last Month (${mDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })})`
            }
        }

        if (dateFilterType === 'by_month') {
            if (!selectedMonth) return { effectiveStartDate: null, effectiveEndDate: null, filterLabel: 'Select Month' }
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
            let label = 'Custom Range'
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

        return { effectiveStartDate: null, effectiveEndDate: null, filterLabel: 'All Time' }
    }, [dateFilterType, startDate, endDate, selectedMonth])

    const isFilterActive = dateFilterType !== 'all'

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

    // All-time totals for reference and comparison
    const allTimeRevenue = useMemo(() => transactions.reduce((acc, t) => acc + t.totalAmount, 0), [transactions])
    const allTimeProfit = useMemo(() => transactions.reduce((acc, t) => acc + t.totalProfit, 0), [transactions])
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
    const totalInventoryPieces = useMemo(() => {
        return products.reduce((acc, p) => acc + (Number(p.stock) || 0), 0)
    }, [products])

    const totalInventoryCapital = useMemo(() => {
        return products.reduce((acc, p) => acc + ((Number(p.stock) || 0) * (Number(p.cost_price) || 0)), 0)
    }, [products])

    const lowStockCount = useMemo(() => {
        return products.filter(p => (Number(p.stock) || 0) <= 5).length
    }, [products])

    // Quick Preset Quantity Helpers
    const presetQuantities = [1, 2, 3, 5, 10]

    // Delete Transaction (with automatic stock restoration accounting for portions)
    async function deleteTransaction(id: string) {
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) {
            setError("Authentication Required. Please log in to delete transactions.")
            return
        }

        const txToDelete = transactions.find(t => t.id === id)
        if (!confirm('Are you sure you want to delete this transaction?')) return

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
                        const restoredStock = Math.round(((targetProduct.stock || 0) + stockToRestore) * 100) / 100
                        
                        await supabase.from('products').update({ stock: restoredStock }).eq('id', targetProduct.id)
                        setProducts(prev => prev.map(p => p.id === targetProduct.id ? { ...p, stock: restoredStock } : p))
                        restoredMsg = ` (Restored ${stockToRestore} unit(s) to "${targetProduct.name}")`
                    }
                }
            }

            setTransactions(prev => prev.filter(t => t.id !== id))
            alert(`Transaction deleted successfully.${restoredMsg}`)
        } catch (err: any) {
            console.error('Delete transaction error:', err)
            alert(err.message || 'Failed to delete transaction.')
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
            alert('Please select a valid product and portion unit.')
            return
        }

        if (sellingPrice === '' || sellPrice <= 0) {
            alert('Please enter a valid selling price for this sale.')
            return
        }

        if (qty <= 0) {
            alert('Please specify a quantity greater than zero.')
            return
        }

        // Calculate exact stock portion to deduct (e.g. 1 of 1/4 Bag = 0.25 bags)
        const portionMultiplier = getUnitMultiplier(activeVariant.unit_name)
        const stockToDeduct = qty * portionMultiplier
        const currentStock = Number(activeProduct.stock) || 0

        // Inventory Stock Warning Check
        if (currentStock <= 0) {
            const proceed = confirm(`Notice: "${activeProduct.name}" is currently OUT OF STOCK (0 units in stock). Do you still want to proceed with recording this sale?`)
            if (!proceed) return
        } else if (stockToDeduct > currentStock) {
            const proceed = confirm(`Notice: You are selling ${stockToDeduct} unit equivalent(s), but only have ${currentStock} unit(s) in stock. Do you want to proceed and reduce the stock?`)
            if (!proceed) return
        }

        setIsSubmitting(true)

        try {
            const itemsString = `${activeProduct.name} (${activeVariant.unit_name}): ${qty}`

            // Insert strictly into available columns: user_id, date, items, total_amount, total_profit
            const payload: any = {
                user_id: user.id,
                date: new Date(transactionDate).toISOString(),
                items: itemsString,
                total_amount: liveTotalAmount,
                total_profit: liveTotalProfit,
            }

            const { data, error: txError } = await supabase.from('transactions').insert([payload]).select()
            if (txError) throw txError

            // Automatically decrement product stock in Supabase!
            const newRemainingStock = Math.max(0, Math.round((currentStock - stockToDeduct) * 100) / 100)
            const { error: stockErr } = await supabase
                .from('products')
                .update({ stock: newRemainingStock })
                .eq('id', activeProduct.id)

            if (stockErr) {
                console.error('Failed to update product stock:', stockErr)
            }

            // Update local products state with the reduced stock
            setProducts(prev => prev.map(p => p.id === activeProduct.id ? { ...p, stock: newRemainingStock } : p))

            const newTxId = data && data[0] ? String(data[0].id) : Math.random().toString()

            const newTx: salesTransaction = {
                id: newTxId,
                date: new Date(transactionDate).toISOString(),
                items: itemsString,
                totalAmount: liveTotalAmount,
                totalProfit: liveTotalProfit,
            }

            setTransactions(prev => [newTx, ...prev])

            // Reset inputs for next sale: reset quantity to 1, clear selling price for seller to enter on next sale
            setQuantity(1)
            setSellingPrice('')
            // Keep the cost price calculated for this portion

            alert(`Sale recorded! Sold ${qty} × ${activeVariant.unit_name} of ${activeProduct.name}. Remaining stock: ${newRemainingStock} units.`)
        } catch (err: any) {
            console.error('Record sale error:', err)
            alert(err.message || 'Failed to record sale.')
        } finally {
            setIsSubmitting(false)
        }
    }

    // Quick Restock Handler
    async function handleQuickRestockSubmit(e: React.FormEvent) {
        e.preventDefault()
        if (!restockProduct) return
        const additional = Number(restockQuantity)
        if (isNaN(additional) || additional <= 0) {
            alert('Please enter a valid number of units/pieces to add.')
            return
        }

        setIsRestocking(true)
        try {
            const currentStock = Number(restockProduct.stock) || 0
            const updatedStock = Math.round((currentStock + additional) * 100) / 100

            const { error: restockErr } = await supabase
                .from('products')
                .update({ stock: updatedStock })
                .eq('id', restockProduct.id)

            if (restockErr) throw restockErr

            setProducts(prev => prev.map(p => p.id === restockProduct.id ? { ...p, stock: updatedStock } : p))
            alert(`Added ${additional} unit(s) to "${restockProduct.name}". New stock: ${updatedStock} units!`)
            setRestockProduct(null)
            setRestockQuantity('')
        } catch (err: any) {
            console.error('Restock error:', err)
            alert(err.message || 'Failed to update stock.')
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
            alert('A product must have at least one unit/portion.')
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
            alert('Please enter a product name (e.g. Rice, Fabric, Sugar).')
            return
        }

        const validUnits = unitNames.map(u => u.trim()).filter(u => u !== '')
        if (validUnits.length === 0) {
            alert('Please enter at least one unit or portion name.')
            return
        }

        const costPriceVal = Number(newCostPrice) || 0
        const stockVal = Number(newStock) || 0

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

                if (selectedProductId === targetId) {
                    const activeUnitName = updatedVariants.find(v => v.id === selectedVariantId)?.unit_name || updatedVariants[0]?.unit_name || ''
                    const mult = getUnitMultiplier(activeUnitName)
                    setCostPrice(Math.round(costPriceVal * mult * 100) / 100)
                }

                alert(`"${newProductName.trim()}" updated successfully!`)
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
                
                if (createdVariants.length > 0) {
                    setSelectedVariantId(createdVariants[0].id)
                    const mult = getUnitMultiplier(createdVariants[0].unit_name)
                    setCostPrice(Math.round(costPriceVal * mult * 100) / 100)
                } else {
                    setSelectedVariantId('')
                    setCostPrice(costPriceVal > 0 ? costPriceVal : '')
                }

                alert(`"${newProductObj.name}" added successfully with ${stockVal} units in stock!`)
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
            alert(err.message || 'Failed to save product.')
        } finally {
            setIsSavingProduct(false)
        }
    }

    if (loading) {
        return (
            <div className="bg-[#FBFBFB] p-4 md:p-8 font-sans w-full">
                <div className="max-w-7xl mx-auto space-y-6 md:space-y-8 animate-pulse">
                    <div className="flex justify-between items-center">
                        <div className="h-8 bg-gray-200 rounded-md w-48 md:w-64"></div>
                        <div className="h-10 bg-gray-200 rounded-xl w-36"></div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 md:gap-6">
                        <div className="h-28 bg-white rounded-xl shadow-sm border border-gray-200"></div>
                        <div className="h-28 bg-white rounded-xl shadow-sm border border-gray-200"></div>
                        <div className="h-28 bg-white rounded-xl shadow-sm border border-gray-200"></div>
                    </div>
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                        <div className="h-96 bg-white rounded-xl shadow-sm border border-gray-200"></div>
                        <div className="lg:col-span-2 h-96 bg-white rounded-xl shadow-sm border border-gray-200"></div>
                    </div>
                </div>
            </div>
        )
    }

    if (error) {
        const isAuthError = error.toLowerCase().includes('log in') || error.toLowerCase().includes('login') || error.toLowerCase().includes('session') || error.toLowerCase().includes('unauthorized') || error.toLowerCase().includes('authentication')
        return (
            <div className="flex items-center justify-center min-h-[80vh] w-full p-4">
                <div className="bg-white p-6 md:p-8 rounded-2xl shadow-sm border border-gray-100 max-w-md w-full text-center space-y-6">
                    <div className="w-16 h-16 bg-blue-50 rounded-full flex items-center justify-center mx-auto">
                        <AlertCircle className="w-8 h-8 text-blue-500" />
                    </div>
                    <div>
                        <h2 className="text-xl md:text-2xl font-bold text-gray-900 tracking-tight mb-2">Authentication Required</h2>
                        <p className="text-gray-500 text-sm">
                            {isAuthError ? "You need to be logged in to securely view and manage your VeriScale dashboard." : `Error: ${error}`}
                        </p>
                    </div>
                    <Link href="/login" className="block w-full bg-gray-900 hover:bg-gray-800 text-white font-medium py-3 px-6 rounded-xl transition-colors duration-200 shadow-sm mt-4">
                        Go to Login
                    </Link>
                </div>
            </div>
        )
    }

    return (
        <div className="bg-[#FBFBFB] p-3 md:p-8 font-sans w-full min-h-screen">
            <div className="max-w-7xl mx-auto space-y-6 md:space-y-8">

                {/* Header Section */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                        <h1 className="text-2xl md:text-3xl font-bold text-gray-900 tracking-tight">Sales & Analytics Overview</h1>
                        <p className="mt-1 text-sm text-gray-600">Track stock pieces, cost &amp; selling prices, automatic deductions, and profits effortlessly.</p>
                    </div>
                    <div className="flex items-center gap-3">
                        <button
                            onClick={handleOpenCreateModal}
                            className="flex items-center gap-2 px-4 py-2.5 bg-gray-900 hover:bg-gray-800 text-white text-sm font-semibold rounded-xl shadow-sm transition-all hover:shadow duration-200"
                        >
                            <Plus className="w-4 h-4 text-emerald-400" />
                            <span>Add Product &amp; Stock</span>
                        </button>
                    </div>
                </div>

                {/* Filter & Period Controls */}
                <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-4 md:p-5 space-y-3.5 transition-all">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                            <div className="p-2 bg-indigo-50 text-indigo-600 rounded-xl">
                                <Calendar className="w-4 h-4" />
                            </div>
                            <div>
                                <div className="flex items-center gap-2">
                                    <h3 className="text-sm font-bold text-gray-900">Period & Date Filter</h3>
                                    {isFilterActive && (
                                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-700 border border-indigo-100">
                                            <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-pulse"></span>
                                            {filterLabel}
                                        </span>
                                    )}
                                </div>
                                <p className="text-xs text-gray-500">Filter sales, revenue, and profit across specific months or custom periods</p>
                            </div>
                        </div>

                        {/* Quick Reset if filtered */}
                        {isFilterActive && (
                            <button
                                type="button"
                                onClick={resetFilter}
                                className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-gray-600 hover:text-gray-900 bg-gray-100 hover:bg-gray-200 rounded-xl transition-colors cursor-pointer"
                            >
                                <RotateCcw className="w-3.5 h-3.5 text-gray-500" />
                                <span>Reset to All Time</span>
                            </button>
                        )}
                    </div>

                    {/* Filter Mode Presets */}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                            type="button"
                            onClick={() => setDateFilterType('all')}
                            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                                dateFilterType === 'all'
                                    ? 'bg-gray-900 text-white shadow-xs'
                                    : 'bg-gray-50 text-gray-600 hover:bg-gray-100 border border-gray-200/60'
                            }`}
                        >
                            All Time
                        </button>
                        <button
                            type="button"
                            onClick={() => setDateFilterType('today')}
                            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                                dateFilterType === 'today'
                                    ? 'bg-gray-900 text-white shadow-xs'
                                    : 'bg-gray-50 text-gray-600 hover:bg-gray-100 border border-gray-200/60'
                            }`}
                        >
                            Today
                        </button>
                        <button
                            type="button"
                            onClick={() => setDateFilterType('this_week')}
                            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                                dateFilterType === 'this_week'
                                    ? 'bg-gray-900 text-white shadow-xs'
                                    : 'bg-gray-50 text-gray-600 hover:bg-gray-100 border border-gray-200/60'
                            }`}
                        >
                            This Week
                        </button>
                        <button
                            type="button"
                            onClick={() => setDateFilterType('this_month')}
                            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                                dateFilterType === 'this_month'
                                    ? 'bg-gray-900 text-white shadow-xs'
                                    : 'bg-gray-50 text-gray-600 hover:bg-gray-100 border border-gray-200/60'
                            }`}
                        >
                            This Month
                        </button>
                        <button
                            type="button"
                            onClick={() => setDateFilterType('last_month')}
                            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                                dateFilterType === 'last_month'
                                    ? 'bg-gray-900 text-white shadow-xs'
                                    : 'bg-gray-50 text-gray-600 hover:bg-gray-100 border border-gray-200/60'
                            }`}
                        >
                            Last Month
                        </button>
                        <button
                            type="button"
                            onClick={() => setDateFilterType('by_month')}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                                dateFilterType === 'by_month'
                                    ? 'bg-indigo-600 text-white shadow-xs ring-2 ring-indigo-200'
                                    : 'bg-indigo-50/70 text-indigo-700 hover:bg-indigo-100 border border-indigo-200/60'
                            }`}
                        >
                            <CalendarRange className="w-3.5 h-3.5" />
                            <span>Monthly Sequence</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setDateFilterType('custom')}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                                dateFilterType === 'custom'
                                    ? 'bg-purple-600 text-white shadow-xs ring-2 ring-purple-200'
                                    : 'bg-purple-50/70 text-purple-700 hover:bg-purple-100 border border-purple-200/60'
                            }`}
                        >
                            <Filter className="w-3.5 h-3.5" />
                            <span>Custom Date Range</span>
                        </button>
                    </div>

                    {/* Sub-Panel: Monthly Sequence Picker */}
                    {dateFilterType === 'by_month' && (
                        <div className="pt-2 border-t border-gray-100 flex flex-wrap items-center gap-2.5 bg-indigo-50/40 p-3 rounded-xl border border-indigo-100">
                            <span className="text-xs font-semibold text-gray-700">Month Sequence:</span>
                            <div className="inline-flex items-center bg-white rounded-lg border border-gray-200 p-0.5 shadow-2xs">
                                <button
                                    type="button"
                                    onClick={() => stepMonth(-1)}
                                    title="Previous Month"
                                    className="p-1.5 text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-md transition-colors cursor-pointer"
                                >
                                    <ChevronLeft className="w-4 h-4" />
                                </button>
                                <input
                                    type="month"
                                    value={selectedMonth}
                                    onChange={(e) => {
                                        if (e.target.value) {
                                            setSelectedMonth(e.target.value)
                                        }
                                    }}
                                    className="px-2.5 py-1 text-xs font-bold text-gray-800 bg-transparent outline-none cursor-pointer"
                                />
                                <button
                                    type="button"
                                    onClick={() => stepMonth(1)}
                                    title="Next Month"
                                    className="p-1.5 text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-md transition-colors cursor-pointer"
                                >
                                    <ChevronRight className="w-4 h-4" />
                                </button>
                            </div>
                            <button
                                type="button"
                                onClick={setTodayMonth}
                                className="px-2.5 py-1 text-xs font-medium text-indigo-700 hover:text-indigo-900 bg-indigo-100/70 hover:bg-indigo-100 rounded-lg transition-colors cursor-pointer"
                            >
                                Current Month
                            </button>
                            <span className="text-xs text-gray-500 ml-auto hidden md:inline">
                                Showing transactions & profits strictly for <strong className="text-gray-800">{formatFriendlyMonth(selectedMonth)}</strong>
                            </span>
                        </div>
                    )}

                    {/* Sub-Panel: Custom Date Range Inputs */}
                    {dateFilterType === 'custom' && (
                        <div className="pt-2 border-t border-gray-100 flex flex-wrap items-center gap-3 bg-purple-50/40 p-3 rounded-xl border border-purple-100">
                            <div className="flex items-center gap-2">
                                <label className="text-xs font-semibold text-gray-700">From:</label>
                                <input
                                    type="date"
                                    value={startDate}
                                    onChange={(e) => setStartDate(e.target.value)}
                                    className="px-3 py-1.5 text-xs font-semibold text-gray-800 bg-white border border-gray-200 rounded-lg outline-none focus:ring-2 focus:ring-purple-200 focus:border-purple-500"
                                />
                            </div>
                            <div className="flex items-center gap-2">
                                <label className="text-xs font-semibold text-gray-700">To:</label>
                                <input
                                    type="date"
                                    value={endDate}
                                    onChange={(e) => setEndDate(e.target.value)}
                                    className="px-3 py-1.5 text-xs font-semibold text-gray-800 bg-white border border-gray-200 rounded-lg outline-none focus:ring-2 focus:ring-purple-200 focus:border-purple-500"
                                />
                            </div>
                            {(startDate || endDate) && (
                                <button
                                    type="button"
                                    onClick={() => { setStartDate(''); setEndDate(''); }}
                                    className="text-xs font-semibold text-gray-500 hover:text-red-600 transition-colors ml-auto cursor-pointer"
                                >
                                    Clear dates
                                </button>
                            )}
                            {startDate && endDate && startDate > endDate && (
                                <div className="w-full text-xs font-medium text-amber-600 flex items-center gap-1.5">
                                    <AlertCircle className="w-3.5 h-3.5" />
                                    <span>&quot;From&quot; date is after &quot;To&quot; date. Please adjust your range.</span>
                                </div>
                            )}
                        </div>
                    )}

                    {/* Filter Summary Banner (when filtered) */}
                    {isFilterActive && (
                        <div className="pt-2.5 border-t border-gray-100 flex flex-wrap items-center justify-between text-xs text-gray-600 gap-2 bg-gray-50/70 px-3.5 py-2.5 rounded-xl border border-gray-100">
                            <div className="flex items-center gap-2">
                                <span className="font-bold text-gray-900">{filterLabel}</span>
                                <span className="text-gray-300">•</span>
                                <span>Showing <strong>{filteredTransactions.length}</strong> {filteredTransactions.length === 1 ? 'sale' : 'sales'} (out of {allTimeSalesCount} total)</span>
                            </div>
                            <div className="flex items-center gap-3 font-medium">
                                <span>Period Sales: <strong className="text-gray-900 font-bold">₦{totalRevenue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></span>
                                <span>Period Profit: <strong className="text-emerald-600 font-bold">₦{totalProfit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></span>
                            </div>
                        </div>
                    )}
                </div>

                {/* Metrics Cards with Per-Product Breakdown Accordions */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 md:gap-6">
                    
                    {/* 1. Total Revenue Card with Dropdown */}
                    <div className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden transition-all duration-200">
                        <div className="p-5 md:p-6">
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                    <span className="text-xs md:text-sm font-semibold text-gray-500 uppercase tracking-wider">Total Revenue</span>
                                    {isFilterActive && (
                                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-100">
                                            Period
                                        </span>
                                    )}
                                </div>
                                <div className="p-2 bg-blue-50 text-blue-600 rounded-xl">
                                    <DollarSign className="w-4 h-4" />
                                </div>
                            </div>
                            <p className="mt-2 text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight">
                                ₦{totalRevenue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </p>
                            {isFilterActive && (
                                <p className="text-[11px] text-gray-400 mt-1">
                                    All-time total: ₦{allTimeRevenue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </p>
                            )}
                            <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between">
                                <button
                                    onClick={() => setShowRevenueBreakdown(!showRevenueBreakdown)}
                                    className="flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800 transition-colors focus:outline-none cursor-pointer"
                                >
                                    <span>{showRevenueBreakdown ? "Hide product breakdown" : "View breakdown by product"}</span>
                                    {showRevenueBreakdown ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                                </button>
                                <span className="text-xs text-gray-400">{productAnalytics.length} goods</span>
                            </div>
                        </div>

                        {/* Revenue Accordion Breakdown List */}
                        {showRevenueBreakdown && (
                            <div className="bg-gray-50/70 border-t border-gray-100 p-4 space-y-3">
                                <h4 className="text-xs font-bold text-gray-600 uppercase tracking-wider">
                                    Revenue Earned per Product {isFilterActive && `(${filterLabel})`}
                                </h4>
                                {productAnalytics.length === 0 ? (
                                    <p className="text-xs text-gray-400 italic">No product revenue recorded for this period.</p>
                                ) : (
                                    <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1">
                                        {productAnalytics.map((item, idx) => (
                                            <div key={idx} className="bg-white p-2.5 rounded-xl border border-gray-100 shadow-2xs space-y-1.5">
                                                <div className="flex justify-between items-center text-xs">
                                                    <span className="font-semibold text-gray-800 truncate max-w-[140px]">{item.name}</span>
                                                    <span className="font-bold text-gray-900">₦{item.revenue.toLocaleString()}</span>
                                                </div>
                                                <div className="w-full bg-gray-100 rounded-full h-1.5 overflow-hidden">
                                                    <div 
                                                        className="bg-indigo-500 h-1.5 rounded-full transition-all duration-500" 
                                                        style={{ width: `${Math.min(100, Math.max(3, item.revenuePercentage))}%` }}
                                                    ></div>
                                                </div>
                                                <div className="flex justify-between text-[11px] text-gray-400">
                                                    <span>{item.salesCount} {item.salesCount === 1 ? 'sale' : 'sales'}</span>
                                                    <span>{item.revenuePercentage.toFixed(1)}% of period total</span>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    {/* 2. Total Profit Card with Dropdown */}
                    <div className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden transition-all duration-200">
                        <div className="p-5 md:p-6">
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                    <span className="text-xs md:text-sm font-semibold text-gray-500 uppercase tracking-wider">Total Profit</span>
                                    {isFilterActive && (
                                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-100">
                                            Period
                                        </span>
                                    )}
                                </div>
                                <div className="p-2 bg-emerald-50 text-emerald-600 rounded-xl">
                                    <TrendingUp className="w-4 h-4" />
                                </div>
                            </div>
                            <p className="mt-2 text-2xl md:text-3xl font-extrabold text-emerald-600 tracking-tight">
                                ₦{totalProfit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </p>
                            {isFilterActive && (
                                <p className="text-[11px] text-gray-400 mt-1">
                                    All-time total: ₦{allTimeProfit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </p>
                            )}
                            <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between">
                                <button
                                    onClick={() => setShowProfitBreakdown(!showProfitBreakdown)}
                                    className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 hover:text-emerald-800 transition-colors focus:outline-none cursor-pointer"
                                >
                                    <span>{showProfitBreakdown ? "Hide product breakdown" : "View breakdown by product"}</span>
                                    {showProfitBreakdown ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                                </button>
                                <span className="text-xs text-gray-400">
                                    {totalRevenue > 0 ? `${((totalProfit / totalRevenue) * 100).toFixed(1)}% margin` : '0% margin'}
                                </span>
                            </div>
                        </div>

                        {/* Profit Accordion Breakdown List */}
                        {showProfitBreakdown && (
                            <div className="bg-emerald-50/30 border-t border-gray-100 p-4 space-y-3">
                                <h4 className="text-xs font-bold text-gray-600 uppercase tracking-wider">
                                    Net Profit Earned per Product {isFilterActive && `(${filterLabel})`}
                                </h4>
                                {productAnalytics.length === 0 ? (
                                    <p className="text-xs text-gray-400 italic">No product profit recorded for this period.</p>
                                ) : (
                                    <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1">
                                        {productAnalytics.map((item, idx) => {
                                            const margin = item.revenue > 0 ? ((item.profit / item.revenue) * 100).toFixed(1) : '0'
                                            return (
                                                <div key={idx} className="bg-white p-2.5 rounded-xl border border-gray-100 shadow-2xs space-y-1.5">
                                                    <div className="flex justify-between items-center text-xs">
                                                        <span className="font-semibold text-gray-800 truncate max-w-[140px]">{item.name}</span>
                                                        <span className="font-bold text-emerald-600">₦{item.profit.toLocaleString()}</span>
                                                    </div>
                                                    <div className="w-full bg-gray-100 rounded-full h-1.5 overflow-hidden">
                                                        <div 
                                                            className="bg-emerald-500 h-1.5 rounded-full transition-all duration-500" 
                                                            style={{ width: `${Math.min(100, Math.max(3, item.profitPercentage))}%` }}
                                                        ></div>
                                                    </div>
                                                    <div className="flex justify-between text-[11px] text-gray-400">
                                                        <span>{margin}% margin</span>
                                                        <span>{item.profitPercentage.toFixed(1)}% of period profit</span>
                                                    </div>
                                                </div>
                                            )
                                        })}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    {/* 3. Total Sales Card */}
                    <div className="bg-white p-5 md:p-6 rounded-2xl shadow-sm border border-gray-200 flex flex-col justify-between">
                        <div>
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                    <span className="text-xs md:text-sm font-semibold text-gray-500 uppercase tracking-wider">Total Sales</span>
                                    {isFilterActive && (
                                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-purple-50 text-purple-700 border border-purple-100">
                                            Period
                                        </span>
                                    )}
                                </div>
                                <div className="p-2 bg-purple-50 text-purple-600 rounded-xl">
                                    <ShoppingBag className="w-4 h-4" />
                                </div>
                            </div>
                            <p className="mt-2 text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight">
                                {totalSalesCount} <span className="text-sm font-normal text-gray-500">completed</span>
                            </p>
                            {isFilterActive && (
                                <p className="text-[11px] text-gray-400 mt-1">
                                    All-time total: {allTimeSalesCount} sales
                                </p>
                            )}
                        </div>
                        <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
                            <span>Average Ticket:</span>
                            <span className="font-semibold text-gray-800">
                                ₦{totalSalesCount > 0 ? (totalRevenue / totalSalesCount).toLocaleString(undefined, { maximumFractionDigits: 0 }) : '0'}
                            </span>
                        </div>
                    </div>

                    {/* 4. In-Stock Inventory & Capital Value Card */}
                    <div className="bg-white p-5 md:p-6 rounded-2xl shadow-sm border border-gray-200 flex flex-col justify-between">
                        <div>
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                    <span className="text-xs md:text-sm font-semibold text-gray-500 uppercase tracking-wider">In-Stock Inventory</span>
                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-100">
                                        Live
                                    </span>
                                </div>
                                <div className="p-2 bg-indigo-50 text-indigo-600 rounded-xl">
                                    <Warehouse className="w-4 h-4" />
                                </div>
                            </div>
                            <p className="mt-2 text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight">
                                {totalInventoryPieces.toLocaleString()} <span className="text-sm font-normal text-gray-500">pieces</span>
                            </p>
                            <p className="text-[11px] text-gray-500 mt-1">
                                ₦{totalInventoryCapital.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} stock capital
                            </p>
                        </div>
                        <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between text-xs">
                            <span className="text-gray-500">{products.length} products</span>
                            {lowStockCount > 0 ? (
                                <span className="text-amber-600 font-semibold flex items-center gap-1">
                                    <AlertTriangle className="w-3.5 h-3.5" /> {lowStockCount} low stock
                                </span>
                            ) : (
                                <span className="text-emerald-600 font-semibold flex items-center gap-1">
                                    <CheckCircle2 className="w-3.5 h-3.5" /> Healthy stock
                                </span>
                            )}
                        </div>
                    </div>

                </div>

                {/* Main Content Grid: Record Sale Form on left, Transactions on right */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 md:gap-8 items-start">
                    
                    {/* RECORD SALE FORM */}
                    <div className="lg:col-span-1">
                        <form onSubmit={handleRecordSale} className="bg-white p-5 md:p-7 rounded-2xl shadow-sm border border-gray-200 space-y-4">
                            
                            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                                <div>
                                    <h2 className="text-lg font-bold text-gray-900">Record New Sale</h2>
                                    <p className="text-xs text-gray-500">Auto-fills prices and reduces stock upon sale</p>
                                </div>
                                <div className="p-1.5 bg-indigo-50 text-indigo-600 rounded-lg">
                                    <Calculator className="w-4 h-4" />
                                </div>
                            </div>

                            {/* 1. Product Dropdown */}
                            <div className="space-y-1.5">
                                <label className="text-xs font-semibold text-gray-700 uppercase tracking-wider">Select Product</label>
                                <select
                                    value={selectedProductId}
                                    onChange={(e) => handleProductChange(e.target.value)}
                                    className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm font-semibold text-gray-900 focus:bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 transition-all outline-none cursor-pointer"
                                >
                                    {products.length === 0 ? (
                                        <option value="">No products found (Add one below)</option>
                                    ) : (
                                        products.map(p => (
                                            <option key={p.id} value={p.id}>
                                                {p.name} ({p.stock ?? 0} pcs in stock)
                                            </option>
                                        ))
                                    )}
                                    <option value="__ADD_NEW__" className="text-indigo-600 font-bold">+ Add New Product &amp; Stock...</option>
                                </select>

                                {/* Live Product Stock & Price Status Indicator */}
                                {activeProduct && (
                                    <div className="pt-1 space-y-1">
                                        <div className="flex items-center justify-between text-xs">
                                            <span className="text-gray-500 font-medium">Available Inventory:</span>
                                            {(activeProduct.stock ?? 0) <= 0 ? (
                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold text-xs bg-red-50 text-red-700 border border-red-200">
                                                    <AlertCircle className="w-3 h-3" /> Out of Stock (0 pcs)
                                                </span>
                                            ) : (activeProduct.stock ?? 0) <= 5 ? (
                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold text-xs bg-amber-50 text-amber-700 border border-amber-200">
                                                    <AlertTriangle className="w-3 h-3" /> Low Stock ({activeProduct.stock} pcs left)
                                                </span>
                                            ) : (
                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold text-xs bg-emerald-50 text-emerald-700 border border-emerald-200">
                                                    <CheckCircle2 className="w-3 h-3" /> {activeProduct.stock} pcs in stock
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* 2. Portion / Unit Dropdown (Automatically divides cost price) */}
                            <div className="space-y-1.5">
                                <div className="flex items-center justify-between">
                                    <label className="text-xs font-semibold text-gray-700 uppercase tracking-wider">Unit / Portion Sold</label>
                                    {activeVariant && (
                                        <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-full border border-indigo-100">
                                            {activeVariant.unit_name} ({getUnitPortionLabel(activeVariant.unit_name)})
                                        </span>
                                    )}
                                </div>
                                <select
                                    value={selectedVariantId}
                                    onChange={(e) => handleVariantChange(e.target.value)}
                                    disabled={!activeProduct || !activeProduct.variants || activeProduct.variants.length === 0}
                                    className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm font-semibold text-gray-900 focus:bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 transition-all outline-none disabled:opacity-50 cursor-pointer"
                                >
                                    {(!activeProduct || !activeProduct.variants || activeProduct.variants.length === 0) ? (
                                        <option value="">No units defined for this product</option>
                                    ) : (
                                        activeProduct.variants.map(v => (
                                            <option key={v.id} value={v.id}>
                                                {v.unit_name}
                                            </option>
                                        ))
                                    )}
                                </select>
                            </div>

                            {/* 3. Cost Price (Auto-Divided) & Selling Price (Seller enters per sale) */}
                            <div className="space-y-1">
                                <div className="grid grid-cols-2 gap-3">
                                    <div className="space-y-1">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-semibold text-gray-700 uppercase tracking-wider">Cost Price (₦)</label>
                                            <span className="text-[10px] text-emerald-700 font-bold bg-emerald-50 px-1 rounded border border-emerald-100">
                                                Auto-Divided
                                            </span>
                                        </div>
                                        <input
                                            type="number"
                                            min="0"
                                            placeholder="₦0"
                                            value={costPrice}
                                            onChange={(e) => setCostPrice(e.target.value === '' ? '' : Number(e.target.value))}
                                            className="w-full px-3.5 py-2 bg-emerald-50/40 border border-emerald-200 rounded-xl text-sm font-bold text-emerald-950 focus:bg-white focus:border-emerald-500 outline-none"
                                        />
                                        <span className="text-[10px] text-gray-400 block truncate">
                                            {activeProduct?.cost_price ? `Full bag cost: ₦${activeProduct.cost_price.toLocaleString()}` : ''}
                                        </span>
                                    </div>
                                    <div className="space-y-1">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-semibold text-gray-700 uppercase tracking-wider">Selling Price (₦)</label>
                                            <span className="text-[10px] text-indigo-700 font-bold bg-indigo-50 px-1 rounded border border-indigo-100">
                                                You Enter
                                            </span>
                                        </div>
                                        <input
                                            type="number"
                                            min="0"
                                            required
                                            placeholder="Enter price"
                                            value={sellingPrice}
                                            onChange={(e) => setSellingPrice(e.target.value === '' ? '' : Number(e.target.value))}
                                            className="w-full px-3.5 py-2 bg-white border border-gray-300 rounded-xl text-sm font-bold text-gray-900 focus:border-indigo-500 outline-none ring-2 ring-indigo-50/60"
                                        />
                                        <span className="text-[10px] text-gray-400 block truncate">
                                            Enter what you sold it for
                                        </span>
                                    </div>
                                </div>
                                <p className="text-[10px] text-gray-500 pt-0.5">
                                    💡 Cost price auto-divides when selecting <strong>{activeVariant?.unit_name || 'portion'}</strong>. You only type your selling price.
                                </p>
                            </div>

                            {/* 4. Quantity Selector with Remaining Stock Preview */}
                            <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                    <label className="text-xs font-semibold text-gray-700 uppercase tracking-wider block">Quantity Sold</label>
                                    {activeProduct && (
                                        <span className="text-[11px] text-gray-500">
                                            After sale: <strong className={((activeProduct.stock ?? 0) - qty) < 0 ? 'text-red-600 font-bold' : 'text-gray-800'}>
                                                {Math.max(0, (activeProduct.stock ?? 0) - qty)} pcs
                                            </strong>
                                        </span>
                                    )}
                                </div>
                                
                                <div className="flex gap-2">
                                    {presetQuantities.map((preset) => {
                                        const isSelected = qty === preset
                                        return (
                                            <button
                                                key={preset}
                                                type="button"
                                                onClick={() => setQuantity(preset)}
                                                className={`flex-1 py-1.5 text-xs font-bold rounded-lg border transition-all ${
                                                    isSelected 
                                                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs' 
                                                        : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100'
                                                }`}
                                            >
                                                {preset}
                                            </button>
                                        )
                                    })}
                                </div>

                                <input
                                    type="number"
                                    min="1"
                                    required
                                    value={quantity}
                                    onChange={(e) => setQuantity(e.target.value === '' ? '' : Number(e.target.value))}
                                    placeholder="Quantity"
                                    className="w-full px-3.5 py-2 bg-white border border-gray-200 rounded-xl text-sm text-gray-800 focus:border-indigo-500 outline-none"
                                />
                            </div>

                            {/* 5. Date Picker */}
                            <div className="space-y-1">
                                <label className="text-xs font-semibold text-gray-700 uppercase tracking-wider">Sale Date</label>
                                <input
                                    type="date"
                                    required
                                    value={transactionDate}
                                    onChange={(e) => setTransactionDate(e.target.value)}
                                    className="w-full px-3.5 py-2 bg-gray-50 border border-gray-200 rounded-xl text-sm text-gray-700 focus:bg-white focus:border-indigo-500 outline-none"
                                />
                            </div>

                            {/* 6. Live Total & Profit Calculation */}
                            <div className="p-3.5 bg-gradient-to-br from-indigo-50/80 to-purple-50/80 rounded-xl border border-indigo-100 space-y-2">
                                <div className="flex justify-between items-center text-xs">
                                    <span className="text-gray-600 font-medium">Total Amount:</span>
                                    <span className="font-extrabold text-sm text-indigo-950">
                                        ₦{liveTotalAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                    </span>
                                </div>
                                <div className="flex justify-between items-center text-xs">
                                    <span className="text-emerald-800 font-medium">Calculated Profit:</span>
                                    <span className="font-bold text-emerald-700">
                                        ₦{liveTotalProfit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                    </span>
                                </div>
                                {liveTotalAmount > 0 && (
                                    <div className="flex justify-between items-center text-[11px] text-gray-400 pt-1 border-t border-indigo-100/60">
                                        <span>Profit Margin:</span>
                                        <span className="font-semibold text-emerald-700">
                                            {((liveTotalProfit / liveTotalAmount) * 100).toFixed(1)}%
                                        </span>
                                    </div>
                                )}
                            </div>

                            {/* 7. Submit Action Button */}
                            <button
                                type="submit"
                                disabled={isSubmitting || !activeProduct || !activeVariant}
                                className="w-full py-3.5 px-4 bg-gray-900 hover:bg-gray-800 disabled:bg-gray-300 disabled:cursor-not-allowed text-white text-sm font-bold rounded-xl shadow-sm transition-all duration-200 flex items-center justify-center gap-2 cursor-pointer"
                            >
                                {isSubmitting ? (
                                    <>
                                        <svg className="animate-spin h-4 w-4 text-white" viewBox="0 0 24 24" fill="none">
                                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                                        </svg>
                                        <span>Recording Sale &amp; Updating Stock...</span>
                                    </>
                                ) : (
                                    <>
                                        <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                                        <span>{products.length === 0 ? "Add Product First" : "Record Sale & Deduct Stock"}</span>
                                    </>
                                )}
                            </button>

                        </form>
                    </div>

                    {/* TRANSACTIONS TABLE & GOODS DIRECTORY */}
                    <div className="lg:col-span-2 space-y-6">

                        {/* Recent Transactions Card */}
                        <div className="bg-white p-5 md:p-6 rounded-2xl shadow-sm border border-gray-200">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-4 md:mb-6">
                                <div>
                                    <div className="flex items-center gap-2">
                                        <h2 className="text-lg font-bold text-gray-900">Recent Transactions</h2>
                                        {isFilterActive && (
                                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
                                                {filterLabel}
                                            </span>
                                        )}
                                    </div>
                                    <p className="text-xs text-gray-500">Portions, sale amounts, and net profits</p>
                                </div>
                                <div className="flex items-center gap-2">
                                    <span className="text-xs font-semibold px-2.5 py-1 bg-gray-100 text-gray-700 rounded-lg">
                                        {filteredTransactions.length} {filteredTransactions.length === 1 ? 'record' : 'records'}
                                        {isFilterActive && ` of ${allTimeSalesCount}`}
                                    </span>
                                    {isFilterActive && (
                                        <button
                                            type="button"
                                            onClick={resetFilter}
                                            title="Reset filter to All Time"
                                            className="p-1 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-md transition-colors cursor-pointer"
                                        >
                                            <RotateCcw className="w-3.5 h-3.5" />
                                        </button>
                                    )}
                                </div>
                            </div>

                            {filteredTransactions.length === 0 ? (
                                <div className="text-center py-12 text-gray-400 bg-gray-50/50 rounded-xl border border-dashed border-gray-200">
                                    <ShoppingBag className="w-8 h-8 mx-auto mb-2 text-gray-300" />
                                    <p className="text-sm font-medium">
                                        {isFilterActive ? 'No sales found for this period.' : 'No sales recorded yet.'}
                                    </p>
                                    <p className="text-xs text-gray-400 mt-1">
                                        {isFilterActive ? (
                                            <button
                                                type="button"
                                                onClick={resetFilter}
                                                className="text-indigo-600 hover:underline font-semibold cursor-pointer"
                                            >
                                                Click here to reset filter to All Time
                                            </button>
                                        ) : (
                                            'Select a product on the left to record your first sale.'
                                        )}
                                    </p>
                                </div>
                            ) : (
                                <div className="overflow-x-auto pb-12 -mx-5 md:-mx-6 px-5 md:px-6">
                                    <table className="w-full text-sm text-left text-gray-500 min-w-[540px]">
                                        <thead className="text-xs text-gray-700 uppercase bg-[#E8F9FF] rounded-lg">
                                            <tr>
                                                <th className="px-4 py-3.5 font-semibold rounded-l-lg">Product & Portion</th>
                                                <th className="px-4 py-3.5 font-semibold">Date</th>
                                                <th className="px-4 py-3.5 font-semibold">Total Sale</th>
                                                <th className="px-4 py-3.5 font-semibold">Net Profit</th>
                                                <th className="px-4 py-3.5 font-semibold text-right rounded-r-lg">Action</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-gray-100">
                                            {filteredTransactions.map((tx) => (
                                                <tr key={tx.id} className="hover:bg-gray-50/80 transition-colors">
                                                    <td className="px-4 py-3.5 font-medium text-gray-900">
                                                        <div className="flex flex-col">
                                                            <span className="font-semibold text-gray-900">{tx.items}</span>
                                                        </div>
                                                    </td>
                                                    <td className="px-4 py-3.5 text-gray-600 text-xs">
                                                        <div className="flex flex-col">
                                                            <span>{new Date(tx.date).toLocaleDateString()}</span>
                                                            <span className="text-[10px] text-gray-400">{new Date(tx.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                                                        </div>
                                                    </td>
                                                    <td className="px-4 py-3.5 text-gray-900 font-semibold">
                                                        ₦{tx.totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                                    </td>
                                                    <td className="px-4 py-3.5 text-emerald-600 font-semibold">
                                                        ₦{tx.totalProfit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                                    </td>
                                                    <td className="px-4 py-3.5 text-right relative">
                                                        <button
                                                            onClick={() => setActiveDropdown(activeDropdown?.id === tx.id ? null : { type: 'transaction', id: tx.id })}
                                                            className="text-gray-400 hover:text-gray-900 p-1.5 rounded-lg hover:bg-gray-100 transition-colors cursor-pointer"
                                                        >
                                                            <MoreVertical className="w-4 h-4" />
                                                        </button>
                                                        {activeDropdown?.id === tx.id && (
                                                            <>
                                                                <div className="fixed inset-0 z-40" onClick={() => setActiveDropdown(null)}></div>
                                                                <div className="absolute right-4 top-10 w-32 bg-white rounded-xl shadow-lg border border-gray-100 z-50 py-1 text-left">
                                                                    <button
                                                                        onClick={() => { setActiveDropdown(null); handleOpenEditTransaction(tx); }}
                                                                        className="w-full px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 hover:text-indigo-600 flex items-center gap-2 font-medium cursor-pointer"
                                                                    >
                                                                        <Pencil className="w-3.5 h-3.5 text-indigo-600" /> Edit
                                                                    </button>
                                                                    <button
                                                                        onClick={() => { setActiveDropdown(null); deleteTransaction(tx.id); }}
                                                                        className="w-full px-3 py-1.5 text-xs text-red-600 hover:bg-red-50 flex items-center gap-2 font-medium cursor-pointer"
                                                                    >
                                                                        <Trash2 className="w-3.5 h-3.5" /> Delete
                                                                    </button>
                                                                </div>
                                                            </>
                                                        )}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>

                        {/* Products & Stock Inventory Directory */}
                        <div className="bg-white p-5 md:p-6 rounded-2xl shadow-sm border border-gray-200">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                                <div className="flex items-center gap-2">
                                    <Boxes className="w-5 h-5 text-indigo-600" />
                                    <div>
                                        <h3 className="text-base font-bold text-gray-900">Your Products &amp; Stock Inventory</h3>
                                        <p className="text-xs text-gray-500">Track purchase costs, selling prices, and remaining pieces</p>
                                    </div>
                                </div>
                                <button
                                    onClick={handleOpenCreateModal}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-gray-900 hover:bg-gray-800 rounded-xl transition-colors shadow-2xs cursor-pointer"
                                >
                                    <Plus className="w-3.5 h-3.5 text-emerald-400" />
                                    <span>Add Product &amp; Stock</span>
                                </button>
                            </div>

                            {products.length === 0 ? (
                                <div className="text-center py-10 text-gray-400 bg-gray-50/50 rounded-xl border border-dashed border-gray-200 space-y-2">
                                    <Boxes className="w-8 h-8 mx-auto text-gray-300" />
                                    <p className="text-sm font-semibold text-gray-700">No products added yet.</p>
                                    <p className="text-xs text-gray-400">Click &quot;Add Product &amp; Stock&quot; to state your first product and its initial quantity.</p>
                                </div>
                            ) : (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                    {products.map(p => {
                                        const stockQty = Number(p.stock) || 0
                                        const costP = Number(p.cost_price) || 0
                                        const sellP = Number(p.price) || 0
                                        const unitProfit = sellP - costP
                                        const totalStockValue = stockQty * costP

                                        return (
                                            <div key={p.id} className="p-4 rounded-2xl border border-gray-200/80 bg-white space-y-3 hover:border-indigo-300 hover:shadow-xs transition-all">
                                                
                                                {/* Header & Stock Status */}
                                                <div className="flex justify-between items-start gap-2">
                                                    <div>
                                                        <h4 className="font-bold text-sm text-gray-900 leading-tight">{p.name}</h4>
                                                        <span className="text-[11px] text-gray-400">{p.variants?.length || 1} unit portion(s)</span>
                                                    </div>
                                                    
                                                    {/* Stock Badge */}
                                                    {stockQty <= 0 ? (
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-50 text-red-700 border border-red-200">
                                                            <span className="w-1.5 h-1.5 rounded-full bg-red-500"></span>
                                                            0 in stock
                                                        </span>
                                                    ) : stockQty <= 5 ? (
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse"></span>
                                                            Low: {stockQty} left
                                                        </span>
                                                    ) : (
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                                                            {stockQty} in stock
                                                        </span>
                                                    )}
                                                </div>

                                                {/* Portion Cost Breakdown Grid (Shows every unit/portion with its divided cost) */}
                                                <div className="flex flex-wrap gap-2 p-2.5 bg-gray-50/90 rounded-xl text-xs border border-gray-100">
                                                    {p.variants && p.variants.length > 0 ? (
                                                        p.variants.map((v) => {
                                                            const mult = getUnitMultiplier(v.unit_name)
                                                            const unitCost = Math.round(costP * mult * 100) / 100
                                                            const formula = getUnitPortionLabel(v.unit_name)
                                                            return (
                                                                <div key={v.id} className="bg-white px-2.5 py-1.5 rounded-lg border border-gray-200/70 shadow-2xs flex-1 min-w-[85px]">
                                                                    <span className="text-gray-500 block text-[10px] font-semibold truncate">
                                                                        {v.unit_name}
                                                                    </span>
                                                                    <span className="font-extrabold text-gray-900 text-xs">
                                                                        ₦{unitCost.toLocaleString()}
                                                                    </span>
                                                                    <span className="text-[9px] text-indigo-600 block font-medium">
                                                                        {formula}
                                                                    </span>
                                                                </div>
                                                            )
                                                        })
                                                    ) : (
                                                        <div className="bg-white px-2.5 py-1.5 rounded-lg border border-gray-200/70 shadow-2xs flex-1">
                                                            <span className="text-gray-400 block text-[10px] font-semibold">Full Unit</span>
                                                            <span className="font-extrabold text-gray-900">₦{costP.toLocaleString()}</span>
                                                        </div>
                                                    )}
                                                </div>

                                                {/* Stock Value & Units */}
                                                <div className="flex items-center justify-between text-[11px] text-gray-500 pt-0.5">
                                                    <span>Total Stock Capital: <strong className="text-gray-900">₦{totalStockValue.toLocaleString()}</strong></span>
                                                    <div className="flex flex-wrap gap-1">
                                                        {p.variants?.map(v => (
                                                            <span key={v.id} className="bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded text-[10px] font-medium">
                                                                {v.unit_name}
                                                            </span>
                                                        ))}
                                                    </div>
                                                </div>

                                                {/* Action Buttons: Restock, Edit, Delete */}
                                                <div className="flex items-center justify-between pt-2 border-t border-gray-100">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleOpenRestockModal(p)}
                                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg transition-colors cursor-pointer"
                                                    >
                                                        <PackagePlus className="w-3.5 h-3.5" />
                                                        <span>+ Restock Bags</span>
                                                    </button>
                                                    <div className="flex items-center gap-1.5">
                                                        <button
                                                            onClick={() => handleOpenEditModal(p)}
                                                            title="Edit Product, Cost & Stock"
                                                            className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-gray-700 hover:text-indigo-600 bg-white rounded-lg border border-gray-200 hover:border-indigo-200 transition-colors shadow-2xs cursor-pointer"
                                                        >
                                                            <Pencil className="w-3 h-3 text-indigo-600" />
                                                            <span>Edit</span>
                                                        </button>
                                                        <button
                                                            onClick={() => handleDeleteProduct(p.id, p.name)}
                                                            title="Delete Product"
                                                            className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-gray-500 hover:text-red-600 bg-white hover:bg-red-50 rounded-lg border border-gray-200 hover:border-red-200 transition-colors shadow-2xs cursor-pointer"
                                                        >
                                                            <Trash2 className="w-3 h-3" />
                                                            <span>Delete</span>
                                                        </button>
                                                    </div>
                                                </div>

                                            </div>
                                        )
                                    })}
                                </div>
                            )}
                        </div>

                    </div>
                </div>

            </div>

            {/* PRODUCT SETUP & EDIT MODAL */}
            {isProductModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-gray-900/60 backdrop-blur-xs overflow-y-auto">
                    <div className="bg-white rounded-3xl shadow-2xl border border-gray-100 max-w-lg w-full p-6 md:p-8 space-y-5 max-h-[90vh] overflow-y-auto">
                        
                        {/* Modal Header */}
                        <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                            <div>
                                <h3 className="text-xl font-extrabold text-gray-900">
                                    {editingProduct ? `Edit "${editingProduct.name}"` : "Add Product & Stock"}
                                </h3>
                                <p className="text-xs text-gray-500">
                                    {editingProduct 
                                        ? "Update full bag cost price and total stock pieces/bags." 
                                        : "Enter product name, cost price for a full bag, and initial stock bought."}
                                </p>
                            </div>
                            <button
                                onClick={() => { setIsProductModalOpen(false); setEditingProduct(null); }}
                                className="p-2 text-gray-400 hover:text-gray-700 rounded-full hover:bg-gray-100 cursor-pointer"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        <form onSubmit={handleSaveProduct} className="space-y-4">
                            
                            {/* 1. Product Name */}
                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-gray-700 uppercase tracking-wider">Product Name</label>
                                <input
                                    type="text"
                                    required
                                    placeholder="e.g. Basmati Rice, Sugar, Beans, Flour, Palm Oil"
                                    value={newProductName}
                                    onChange={(e) => setNewProductName(e.target.value)}
                                    className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm text-gray-900 font-semibold focus:bg-white focus:border-indigo-500 outline-none"
                                />
                            </div>

                            {/* 2. Cost Price (Full Bag / Unit Cost) */}
                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-gray-700 uppercase tracking-wider">
                                    Cost Price (₦) — Full Unit / Full Bag Cost
                                </label>
                                <input
                                    type="number"
                                    min="0"
                                    required
                                    placeholder="e.g. ₦80,000"
                                    value={newCostPrice}
                                    onChange={(e) => setNewCostPrice(e.target.value === '' ? '' : Number(e.target.value))}
                                    className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm text-gray-900 font-semibold focus:bg-white focus:border-indigo-500 outline-none"
                                />
                                <span className="text-[10px] text-gray-400 block">
                                    What you paid for 1 full bag/unit. When you sell 1/2, 1/4, 2/12, or 1/12 bag, the system will divide this cost automatically.
                                </span>
                            </div>

                            {/* 3. Pieces / Bags Bought */}
                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-gray-700 uppercase tracking-wider">
                                    How Many Pieces / Bags Did You Buy?
                                </label>
                                <input
                                    type="number"
                                    min="0"
                                    required
                                    placeholder="e.g. 50"
                                    value={newStock}
                                    onChange={(e) => setNewStock(e.target.value === '' ? '' : Number(e.target.value))}
                                    className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm text-gray-900 font-semibold focus:bg-white focus:border-indigo-500 outline-none"
                                />
                                <span className="text-[10px] text-gray-400 block">
                                    Total bags or pieces currently available in your inventory.
                                </span>
                            </div>

                            {/* 4. Live Automatic Portion Cost Breakdown (Dynamically displays every defined unit) */}
                            {Number(newCostPrice) > 0 && (
                                <div className="p-3.5 bg-gradient-to-br from-indigo-50/80 to-emerald-50/80 rounded-2xl border border-indigo-100 space-y-2.5">
                                    <div className="flex items-center justify-between text-xs font-bold text-gray-800">
                                        <span>Automatic Portion Cost Breakdown:</span>
                                        <span className="text-[10px] text-indigo-700 bg-white px-2 py-0.5 rounded-full border border-indigo-100">
                                            Calculated Live
                                        </span>
                                    </div>
                                    <div className="flex flex-wrap gap-2 text-xs">
                                        {unitNames.filter(u => u.trim() !== '').map((unit, idx) => {
                                            const mult = getUnitMultiplier(unit)
                                            const unitCost = Math.round((Number(newCostPrice) || 0) * mult * 100) / 100
                                            const label = getUnitPortionLabel(unit)
                                            return (
                                                <div key={idx} className="bg-white p-2.5 rounded-xl border border-indigo-100 shadow-2xs text-center flex-1 min-w-[95px]">
                                                    <span className="text-gray-600 block text-[11px] font-bold truncate">{unit}</span>
                                                    <span className="font-extrabold text-indigo-950 text-xs">₦{unitCost.toLocaleString()}</span>
                                                    <span className="text-[9px] text-indigo-600 block mt-0.5 font-medium">{label}</span>
                                                </div>
                                            )
                                        })}
                                    </div>
                                    {Number(newStock) > 0 && (
                                        <div className="flex justify-between items-center text-xs pt-1.5 border-t border-indigo-100 text-gray-700">
                                            <span>Total Inventory Capital ({newStock} bags/units):</span>
                                            <strong className="text-gray-900 font-extrabold">
                                                ₦{((Number(newStock) || 0) * (Number(newCostPrice) || 0)).toLocaleString()}
                                            </strong>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* 5. Units / Portions Setup */}
                            <div className="space-y-2 pt-1 border-t border-gray-100">
                                <div className="flex justify-between items-center">
                                    <label className="text-xs font-bold text-gray-700 uppercase tracking-wider">Portion / Selling Units</label>
                                    <span className="text-[10px] text-gray-400">Optional custom units</span>
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                    <button
                                        type="button"
                                        onClick={() => applyUnitPreset('pieces')}
                                        className="px-2.5 py-1 text-xs font-semibold bg-purple-50 text-purple-700 border border-purple-200 rounded-lg hover:bg-purple-100 transition-colors cursor-pointer"
                                    >
                                        📦 Pieces (Single, Pack, Carton)
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => applyUnitPreset('bags')}
                                        className="px-2.5 py-1 text-xs font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-lg hover:bg-indigo-100 transition-colors cursor-pointer"
                                    >
                                        🌾 Bags &amp; Portions (Full, 1/2, 1/4, 2/12, 1/12)
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => applyUnitPreset('weight')}
                                        className="px-2.5 py-1 text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg hover:bg-emerald-100 transition-colors cursor-pointer"
                                    >
                                        ⚖️ Weight (1kg, 1/2kg)
                                    </button>
                                </div>

                                <div className="space-y-2 max-h-40 overflow-y-auto pr-1 pt-1">
                                    {unitNames.map((unit, idx) => (
                                        <div key={idx} className="flex items-center gap-2">
                                            <input
                                                type="text"
                                                required
                                                placeholder={`e.g. Single Piece, Pack, 1 Kg`}
                                                value={unit}
                                                onChange={(e) => updateUnitName(idx, e.target.value)}
                                                className="flex-1 px-3 py-1.5 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold text-gray-800 focus:bg-white focus:border-indigo-500 outline-none"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => removeUnitRow(idx)}
                                                className="p-1.5 text-gray-400 hover:text-red-600 rounded-lg hover:bg-gray-100 transition-colors cursor-pointer"
                                            >
                                                <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                                <button
                                    type="button"
                                    onClick={addUnitRow}
                                    className="inline-flex items-center gap-1 text-xs font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                                >
                                    <Plus className="w-3.5 h-3.5" /> Add another unit
                                </button>
                            </div>

                            {/* Modal Actions */}
                            <div className="flex items-center justify-between pt-3 border-t border-gray-100">
                                {editingProduct ? (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const prod = editingProduct
                                            setIsProductModalOpen(false)
                                            setEditingProduct(null)
                                            handleDeleteProduct(prod.id, prod.name)
                                        }}
                                        className="px-3.5 py-2.5 text-xs font-semibold text-red-600 hover:text-red-700 bg-red-50 hover:bg-red-100 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
                                    >
                                        <Trash2 className="w-3.5 h-3.5" />
                                        <span>Delete Product</span>
                                    </button>
                                ) : (
                                    <div></div>
                                )}
                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => { setIsProductModalOpen(false); setEditingProduct(null); }}
                                        className="px-4 py-2.5 text-xs font-semibold text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-xl transition-colors cursor-pointer"
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        type="submit"
                                        disabled={isSavingProduct}
                                        className="px-5 py-2.5 text-xs font-bold text-white bg-gray-900 hover:bg-gray-800 disabled:opacity-50 rounded-xl shadow-sm transition-all flex items-center gap-2 cursor-pointer"
                                    >
                                        {isSavingProduct ? "Saving..." : (editingProduct ? "Update Product & Stock" : "Save Product & Stock")}
                                    </button>
                                </div>
                            </div>

                        </form>

                    </div>
                </div>
            )}

            {/* QUICK RESTOCK MODAL */}
            {restockProduct && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-gray-900/60 backdrop-blur-xs">
                    <div className="bg-white rounded-3xl shadow-2xl border border-gray-100 max-w-md w-full p-6 space-y-4">
                        <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                            <div className="flex items-center gap-2.5">
                                <div className="p-2 bg-emerald-50 text-emerald-600 rounded-xl">
                                    <PackagePlus className="w-5 h-5" />
                                </div>
                                <div>
                                    <h3 className="text-lg font-bold text-gray-900">Restock Product</h3>
                                    <p className="text-xs text-gray-500">Add pieces bought to update inventory</p>
                                </div>
                            </div>
                            <button
                                onClick={() => { setRestockProduct(null); setRestockQuantity(''); }}
                                className="p-1.5 text-gray-400 hover:text-gray-700 rounded-full hover:bg-gray-100 cursor-pointer"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        <form onSubmit={handleQuickRestockSubmit} className="space-y-4">
                            <div className="p-3 bg-gray-50 rounded-xl space-y-1">
                                <span className="text-xs text-gray-400 block font-medium">Selected Product:</span>
                                <h4 className="font-bold text-sm text-gray-900">{restockProduct.name}</h4>
                                <div className="flex items-center justify-between text-xs text-gray-600 pt-1">
                                    <span>Current Stock: <strong className="text-gray-900">{restockProduct.stock ?? 0} pieces</strong></span>
                                    <span>Cost: ₦{(restockProduct.cost_price ?? 0).toLocaleString()}</span>
                                </div>
                            </div>

                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-gray-700 uppercase tracking-wider">
                                    How many new pieces did you buy?
                                </label>
                                <input
                                    type="number"
                                    min="1"
                                    required
                                    autoFocus
                                    placeholder="e.g. 20, 50, 100"
                                    value={restockQuantity}
                                    onChange={(e) => setRestockQuantity(e.target.value === '' ? '' : Number(e.target.value))}
                                    className="w-full px-3.5 py-2.5 bg-white border border-gray-200 rounded-xl text-sm font-semibold text-gray-900 focus:border-indigo-500 outline-none"
                                />
                            </div>

                            {Number(restockQuantity) > 0 && (
                                <div className="p-3 bg-emerald-50/70 rounded-xl border border-emerald-100 text-xs flex justify-between items-center text-emerald-900">
                                    <span>New Total Stock:</span>
                                    <span className="font-extrabold text-sm text-emerald-700">
                                        {(restockProduct.stock ?? 0) + Number(restockQuantity)} pieces
                                    </span>
                                </div>
                            )}

                            <div className="flex justify-end gap-2.5 pt-2">
                                <button
                                    type="button"
                                    onClick={() => { setRestockProduct(null); setRestockQuantity(''); }}
                                    className="px-4 py-2 text-xs font-semibold text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-xl transition-colors cursor-pointer"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={isRestocking || !restockQuantity || Number(restockQuantity) <= 0}
                                    className="px-5 py-2 text-xs font-bold text-white bg-gray-900 hover:bg-gray-800 disabled:opacity-50 rounded-xl shadow-sm transition-all flex items-center gap-1.5 cursor-pointer"
                                >
                                    <PackagePlus className="w-4 h-4 text-emerald-400" />
                                    <span>{isRestocking ? "Updating Stock..." : "Confirm Restock"}</span>
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* EDIT TRANSACTION MODAL */}
            {editingTransaction && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-gray-900/60 backdrop-blur-xs">
                    <div className="bg-white rounded-3xl shadow-2xl border border-gray-100 max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
                        <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                            <div className="flex items-center gap-2.5">
                                <div className="p-2 bg-indigo-50 text-indigo-600 rounded-xl">
                                    <Pencil className="w-5 h-5" />
                                </div>
                                <div>
                                    <h3 className="text-lg font-bold text-gray-900">Edit Transaction Record</h3>
                                    <p className="text-xs text-gray-500">Update sale details, portion, prices, or date</p>
                                </div>
                            </div>
                            <button
                                onClick={() => setEditingTransaction(null)}
                                className="p-1.5 text-gray-400 hover:text-gray-700 rounded-full hover:bg-gray-100 cursor-pointer"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        <form onSubmit={handleUpdateTransaction} className="space-y-4">
                            {/* 1. Product Selection */}
                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-gray-700 uppercase tracking-wider">Product</label>
                                <select
                                    value={editTxProductId}
                                    onChange={(e) => handleEditTxProductChange(e.target.value)}
                                    className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm font-semibold text-gray-900 focus:bg-white focus:border-indigo-500 outline-none cursor-pointer"
                                >
                                    {products.map(p => (
                                        <option key={p.id} value={p.id}>
                                            {p.name} ({p.stock ?? 0} pcs in stock)
                                        </option>
                                    ))}
                                </select>
                            </div>

                            {/* 2. Portion / Unit Sold */}
                            <div className="space-y-1.5">
                                <div className="flex items-center justify-between">
                                    <label className="text-xs font-bold text-gray-700 uppercase tracking-wider">Unit / Portion Sold</label>
                                    {activeEditVariant && (
                                        <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-full border border-indigo-100">
                                            {activeEditVariant.unit_name} ({getUnitPortionLabel(activeEditVariant.unit_name)})
                                        </span>
                                    )}
                                </div>
                                <select
                                    value={editTxVariantId}
                                    onChange={(e) => handleEditTxVariantChange(e.target.value)}
                                    disabled={!activeEditProduct || !activeEditProduct.variants || activeEditProduct.variants.length === 0}
                                    className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm font-semibold text-gray-900 focus:bg-white focus:border-indigo-500 outline-none cursor-pointer"
                                >
                                    {activeEditProduct?.variants?.map(v => (
                                        <option key={v.id} value={v.id}>
                                            {v.unit_name}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            {/* 3. Cost Price & Selling Price */}
                            <div className="grid grid-cols-2 gap-3">
                                <div className="space-y-1">
                                    <div className="flex items-center justify-between">
                                        <label className="text-xs font-bold text-gray-700 uppercase tracking-wider">Cost Price (₦)</label>
                                        <span className="text-[10px] text-emerald-700 font-bold bg-emerald-50 px-1 rounded border border-emerald-100">
                                            Auto-Divided
                                        </span>
                                    </div>
                                    <input
                                        type="number"
                                        min="0"
                                        placeholder="₦0"
                                        value={editTxCostPrice}
                                        onChange={(e) => setEditTxCostPrice(e.target.value === '' ? '' : Number(e.target.value))}
                                        className="w-full px-3.5 py-2 bg-emerald-50/40 border border-emerald-200 rounded-xl text-sm font-bold text-emerald-950 focus:bg-white focus:border-emerald-500 outline-none"
                                    />
                                    <span className="text-[10px] text-gray-400 block truncate">
                                        {activeEditProduct?.cost_price ? `Full unit cost: ₦${activeEditProduct.cost_price.toLocaleString()}` : ''}
                                    </span>
                                </div>

                                <div className="space-y-1">
                                    <div className="flex items-center justify-between">
                                        <label className="text-xs font-bold text-gray-700 uppercase tracking-wider">Selling Price (₦)</label>
                                        <span className="text-[10px] text-indigo-700 font-bold bg-indigo-50 px-1 rounded border border-indigo-100">
                                            Per Unit
                                        </span>
                                    </div>
                                    <input
                                        type="number"
                                        min="0"
                                        required
                                        placeholder="₦0"
                                        value={editTxSellingPrice}
                                        onChange={(e) => setEditTxSellingPrice(e.target.value === '' ? '' : Number(e.target.value))}
                                        className="w-full px-3.5 py-2 bg-white border border-gray-300 rounded-xl text-sm font-bold text-gray-900 focus:border-indigo-500 outline-none ring-2 ring-indigo-50/60"
                                    />
                                    <span className="text-[10px] text-gray-400 block truncate">
                                        Unit selling price
                                    </span>
                                </div>
                            </div>

                            {/* 4. Quantity Sold & Date */}
                            <div className="grid grid-cols-2 gap-3">
                                <div className="space-y-1">
                                    <label className="text-xs font-bold text-gray-700 uppercase tracking-wider">Quantity Sold</label>
                                    <input
                                        type="number"
                                        min="1"
                                        required
                                        value={editTxQuantity}
                                        onChange={(e) => setEditTxQuantity(e.target.value === '' ? '' : Number(e.target.value))}
                                        className="w-full px-3.5 py-2 bg-white border border-gray-200 rounded-xl text-sm font-semibold text-gray-900 focus:border-indigo-500 outline-none"
                                    />
                                </div>

                                <div className="space-y-1">
                                    <label className="text-xs font-bold text-gray-700 uppercase tracking-wider">Date of Sale</label>
                                    <input
                                        type="date"
                                        required
                                        value={editTxDate}
                                        onChange={(e) => setEditTxDate(e.target.value)}
                                        className="w-full px-3.5 py-2 bg-white border border-gray-200 rounded-xl text-xs font-semibold text-gray-900 focus:border-indigo-500 outline-none"
                                    />
                                </div>
                            </div>

                            {/* 5. Live Calculation Preview */}
                            <div className="p-3.5 bg-gradient-to-br from-indigo-50/70 to-emerald-50/70 rounded-2xl border border-indigo-100 space-y-2">
                                <div className="flex items-center justify-between text-xs font-bold text-gray-800">
                                    <span>Updated Financial Summary:</span>
                                    <span className="text-[10px] text-emerald-700 font-bold bg-white px-2 py-0.5 rounded-full border border-emerald-100">
                                        Live Calculation
                                    </span>
                                </div>
                                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                                    <div className="bg-white p-2 rounded-xl border border-gray-100 shadow-2xs">
                                        <span className="text-gray-400 block text-[10px] font-medium">Total Sale</span>
                                        <span className="font-extrabold text-gray-900 text-xs">₦{editLiveTotalAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                    </div>
                                    <div className="bg-white p-2 rounded-xl border border-gray-100 shadow-2xs">
                                        <span className="text-gray-400 block text-[10px] font-medium">Total Cost</span>
                                        <span className="font-extrabold text-gray-600 text-xs">₦{editLiveTotalCost.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                    </div>
                                    <div className="bg-white p-2 rounded-xl border border-emerald-200 shadow-2xs">
                                        <span className="text-emerald-600 block text-[10px] font-bold">Net Profit</span>
                                        <span className="font-extrabold text-emerald-700 text-xs">₦{editLiveTotalProfit.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                    </div>
                                </div>
                            </div>

                            {/* Modal Buttons */}
                            <div className="flex justify-end gap-2.5 pt-2 border-t border-gray-100">
                                <button
                                    type="button"
                                    onClick={() => setEditingTransaction(null)}
                                    className="px-4 py-2.5 text-xs font-semibold text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-xl transition-colors cursor-pointer"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={isSavingTx}
                                    className="px-5 py-2.5 text-xs font-bold text-white bg-gray-900 hover:bg-gray-800 disabled:opacity-50 rounded-xl shadow-sm transition-all flex items-center gap-1.5 cursor-pointer"
                                >
                                    <Pencil className="w-3.5 h-3.5 text-emerald-400" />
                                    <span>{isSavingTx ? "Saving..." : "Save Transaction Changes"}</span>
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

        </div>
    )
}