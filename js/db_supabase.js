/**
 * Camada de Acesso a Dados do Supabase (employees, vacations, receipts, receipt_items, company_settings)
 */
import { supabase } from './supabase.js?v=15';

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

// ============================================================================
// FÉRIAS (vacations)
// ============================================================================

/**
 * Busca todos os registros de férias do usuário autenticado
 * @returns {Promise<Array>}
 */
export async function fetchVacationsFromSupabase() {
    if (!supabase) return null;

    const { data, error } = await supabase
        .from('vacations')
        .select('*')
        .order('updated_at', { ascending: false })
        .order('created_at', { ascending: false });

    if (error) {
        throw new Error(error.message);
    }

    return data || [];
}

/**
 * Cria ou atualiza o registro de férias de um funcionário no Supabase
 * @param {string|null} vacationId
 * @param {string} employeeId
 * @param {Object} vacationData
 * @returns {Promise<Object>}
 */
export async function upsertVacationInSupabase(vacationId, employeeId, vacationData) {
    if (!supabase) return null;

    let targetId = vacationId || null;

    // Se não temos o ID do registro de férias, verificar se já existe um para este funcionário
    if (!targetId) {
        const { data: existing, error: findError } = await supabase
            .from('vacations')
            .select('id')
            .eq('employee_id', employeeId)
            .order('updated_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        if (findError) {
            throw new Error(findError.message);
        }
        if (existing?.id) {
            targetId = existing.id;
        }
    }

    if (targetId) {
        const { data, error } = await supabase
            .from('vacations')
            .update(vacationData)
            .eq('id', targetId)
            .select('*')
            .single();

        if (error) {
            throw new Error(error.message);
        }
        return data;
    } else {
        const { data, error } = await supabase
            .from('vacations')
            .insert(vacationData)
            .select('*')
            .single();

        if (error) {
            throw new Error(error.message);
        }
        return data;
    }
}

/**
 * Remove registros de férias de um funcionário quando a data prevista é limpa
 * @param {string} employeeId
 * @returns {Promise<boolean>}
 */
export async function deleteVacationsByEmployeeFromSupabase(employeeId) {
    if (!supabase) return false;

    const { error } = await supabase
        .from('vacations')
        .delete()
        .eq('employee_id', employeeId);

    if (error) {
        throw new Error(error.message);
    }

    return true;
}

// ============================================================================
// CONFIGURAÇÕES DA EMPRESA (company_settings)
// ============================================================================

/**
 * Busca as configurações da empresa do usuário autenticado
 * @returns {Promise<{data: Object|null, tableMissing: boolean}>}
 */
export async function fetchCompanySettingsFromSupabase() {
    if (!supabase) return { data: null, tableMissing: false };

    const { data, error } = await supabase
        .from('company_settings')
        .select('*')
        .maybeSingle();

    if (error) {
        if (error.code === 'PGRST205' || error.code === '42P01') {
            return { data: null, tableMissing: true };
        }
        throw new Error(error.message);
    }

    return { data: data || null, tableMissing: false };
}

/**
 * Cria ou atualiza as configurações da empresa do usuário autenticado
 * @param {Object} settingsData
 * @returns {Promise<Object>}
 */
export async function upsertCompanySettingsInSupabase(settingsData) {
    if (!supabase) return null;

    const { data, error } = await supabase
        .from('company_settings')
        .upsert(settingsData, { onConflict: 'user_id' })
        .select('*')
        .single();

    if (error) {
        if (error.code === 'PGRST205' || error.code === '42P01') {
            const missingErr = new Error('A tabela company_settings ainda não foi criada no Supabase. Execute a migration SQL no painel do Supabase.');
            missingErr.code = 'TABLE_MISSING';
            throw missingErr;
        }
        throw new Error(error.message);
    }

    return data;
}
