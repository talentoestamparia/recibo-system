/**
 * Camada de Acesso a Dados do Supabase (employees, receipts, receipt_items)
 */
import { supabase } from './supabase.js?v=14';

/**
 * Busca a lista de funcionários cadastrados no Supabase para o usuário logado
 * @returns {Promise<Array>}
 */
export async function fetchEmployeesFromSupabase() {
    if (!supabase) return null;
    
    const { data, error } = await supabase
        .from('employees')
        .select('*')
        .order('name');
        
    if (error) {
        throw new Error(error.message);
    }
    
    return data;
}

/**
 * Insere um novo funcionário no Supabase
 * @param {Object} remoteData 
 * @returns {Promise<Object>}
 */
export async function insertEmployeeToSupabase(remoteData) {
    if (!supabase) return null;
    
    const { data, error } = await supabase
        .from('employees')
        .insert(remoteData)
        .select()
        .single();
        
    if (error) {
        throw new Error(error.message);
    }
    
    return data;
}

/**
 * Atualiza um funcionário existente no Supabase
 * @param {string} id 
 * @param {Object} remoteData 
 * @returns {Promise<Object>}
 */
export async function updateEmployeeInSupabase(id, remoteData) {
    if (!supabase) return null;
    
    const { data, error } = await supabase
        .from('employees')
        .update(remoteData)
        .eq('id', id)
        .select()
        .single();
        
    if (error) {
        throw new Error(error.message);
    }
    
    return data;
}

/**
 * Exclui um funcionário no Supabase
 * @param {string} id 
 * @returns {Promise<boolean>}
 */
export async function deleteEmployeeFromSupabase(id) {
    if (!supabase) return false;
    
    const { error } = await supabase
        .from('employees')
        .delete()
        .eq('id', id);
        
    if (error) {
        throw new Error(error.message);
    }
    
    return true;
}

// ============================================================================
// RECIBOS DE PAGAMENTO (receipts + receipt_items)
// ============================================================================

/**
 * Busca todos os recibos do usuário autenticado com seus itens e dados do funcionário
 * @returns {Promise<Array>}
 */
export async function fetchReceiptsFromSupabase() {
    if (!supabase) return null;

    const { data, error } = await supabase
        .from('receipts')
        .select(`
            *,
            employees ( id, name ),
            receipt_items ( * )
        `)
        .order('reference_month', { ascending: false })
        .order('issue_date', { ascending: false })
        .order('created_at', { ascending: false });

    if (error) {
        throw new Error(error.message);
    }

    return data || [];
}

/**
 * Busca um único recibo por ID no Supabase
 * @param {string} id
 * @returns {Promise<Object|null>}
 */
export async function fetchReceiptByIdFromSupabase(id) {
    if (!supabase) return null;

    const { data, error } = await supabase
        .from('receipts')
        .select(`
            *,
            employees ( id, name ),
            receipt_items ( * )
        `)
        .eq('id', id)
        .maybeSingle();

    if (error) {
        throw new Error(error.message);
    }

    return data || null;
}

/**
 * Cria ou atualiza um recibo e substitui seus itens em receipt_items no Supabase
 * @param {string|null} receiptId - UUID se for edição de recibo existente
 * @param {Object} receiptData - Payload da tabela receipts
 * @param {Array} itemsData - Lista de itens da tabela receipt_items
 * @returns {Promise<Object>}
 */
export async function upsertReceiptInSupabase(receiptId, receiptData, itemsData = []) {
    if (!supabase) return null;

    let savedReceipt = null;

    if (receiptId) {
        const { data, error } = await supabase
            .from('receipts')
            .update(receiptData)
            .eq('id', receiptId)
            .select('*, employees ( id, name )')
            .single();

        if (error) {
            if (error.code === '23505') {
                throw new Error('Já existe outro recibo deste tipo para este funcionário nesta competência.');
            }
            throw new Error(error.message);
        }
        savedReceipt = data;
    } else {
        const { data, error } = await supabase
            .from('receipts')
            .upsert(receiptData, {
                onConflict: 'user_id,employee_id,reference_month,receipt_type'
            })
            .select('*, employees ( id, name )')
            .single();

        if (error) {
            throw new Error(error.message);
        }
        savedReceipt = data;
    }

    // Substituir os itens do recibo para evitar duplicidade em edições/upserts
    const { error: deleteItemsError } = await supabase
        .from('receipt_items')
        .delete()
        .eq('receipt_id', savedReceipt.id);

    if (deleteItemsError) {
        throw new Error('Recibo salvo, mas falhou ao limpar itens antigos: ' + deleteItemsError.message);
    }

    let savedItems = [];
    if (Array.isArray(itemsData) && itemsData.length > 0) {
        const rowsToInsert = itemsData.map((item, idx) => ({
            user_id: receiptData.user_id,
            receipt_id: savedReceipt.id,
            item_type: item.item_type,
            description: (item.description || '').trim() || 'Item',
            amount: Number(item.amount) || 0,
            is_recurring: Boolean(item.is_recurring),
            display_order: item.display_order !== undefined ? item.display_order : idx
        }));

        const { data: insertedItems, error: insertItemsError } = await supabase
            .from('receipt_items')
            .insert(rowsToInsert)
            .select('*');

        if (insertItemsError) {
            throw new Error('Recibo salvo, mas falhou ao gravar itens: ' + insertItemsError.message);
        }

        savedItems = insertedItems || [];
    }

    return {
        ...savedReceipt,
        receipt_items: savedItems
    };
}

/**
 * Exclui um recibo no Supabase (receipt_items são excluídos em cascata)
 * @param {string} id
 * @returns {Promise<boolean>}
 */
export async function deleteReceiptFromSupabase(id) {
    if (!supabase) return false;

    const { error } = await supabase
        .from('receipts')
        .delete()
        .eq('id', id);

    if (error) {
        throw new Error(error.message);
    }

    return true;
}
