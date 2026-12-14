/**
 * Sistema de Recibos de Pagamento - Camada de Banco de Dados (Supabase Ready)
 * 
 * Este arquivo abstrai todas as operações de banco de dados do sistema.
 * Inicialmente, ele utiliza o localStorage para armazenar as informações, mas todas as
 * funções retornam Promises e são assíncronas.
 * 
 * PARA MIGRAR PARA O SUPABASE:
 * 1. Adicione a biblioteca do Supabase no index.html:
 *    <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
 * 
 * 2. Inicialize o cliente do Supabase:
 *    const supabase = supabase.createClient('SUA_URL_SUPABASE', 'SUA_CHAVE_ANONIMA')
 * 
 * 3. Substitua o corpo das funções abaixo pelas consultas correspondentes do Supabase:
 *    Ex:
 *    export async function getEmployees() {
 *        const { data, error } = await supabase.from('funcionarios').select('*').order('nome');
 *        if (error) throw error;
 *        return data;
 *    }
 */
import { supabase } from './supabase.js?v=15';
import * as remoteDb from './db_supabase.js?v=15';

// Chaves do LocalStorage
const KEYS = {
    EMPLOYEES: 'recibos_db_employees',
    RECEIPTS: 'recibos_db_receipts',
    RECEIPTS_BACKUP: 'recibos_db_receipts_backup_before_sync',
    RECEIPTS_UNMIGRATED: 'recibos_db_receipts_unmigrated',
    SETTINGS: 'recibos_db_settings'
};

const UUID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
let hasCheckedReceiptMigration = false;
let pendingReceiptMigration = null;
let hasCheckedVacationMigration = false;
let hasCheckedSettingsMigration = false;

const VACATION_STATUS_TO_REMOTE = {
    pendente: 'pending',
    programada: 'scheduled',
    andamento: 'in_progress',
    concluida: 'completed'
};

const VACATION_STATUS_FROM_REMOTE = {
    pending: 'pendente',
    scheduled: 'programada',
    in_progress: 'andamento',
    completed: 'concluida'
};

function isUuid(val) {
    return typeof val === 'string' && UUID_REGEX.test(val);
}

function normalizeName(name) {
    return (name || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toUpperCase();
}

// Dados padrão iniciais (Seed)
const DEFAULT_SETTINGS = {
    empresa_nome: 'ESTAMPARIA JL LTDA - ME',
    empresa_cnpj: '25.140.946/0001-84',
    empresa_cidade: 'Sarandi-PR',
    empresa_logo: '', // Base64 ou URL
    cor_principal: '#1e3f20' // Verde elegante floresta
};

const DEFAULT_EMPLOYEES = [
    {
        id: 'emp-1',
        nome: 'Kevin Eduardo',
        cpf: '123.456.789-00',
        cargo: 'Auxiliar de Estamparia',
        data_admissao: '2024-02-15',
        salario_base: 1621.00,
        telefone: '(44) 99876-5432',
        observacoes: 'Funcionário excelente, pontual.',
        ferias_data_prevista: '2026-08-10', // ~20 dias a partir da data atual (2026-07-21)
        ferias_dias: 30,
        ferias_status: 'programada'
    },
    {
        id: 'emp-2',
        nome: 'Ana Julia Santos',
        cpf: '987.654.321-11',
        cargo: 'Designer de Estampas',
        data_admissao: '2023-05-10',
        salario_base: 2450.00,
        telefone: '(44) 99123-4567',
        observacoes: 'Necessita agendar período de férias.',
        ferias_data_prevista: '2026-05-01', // Férias vencidas
        ferias_dias: 30,
        ferias_status: 'pendente'
    },
    {
        id: 'emp-3',
        nome: 'Carlos Henrique Lima',
        cpf: '456.789.123-22',
        cargo: 'Supervisor de Produção',
        data_admissao: '2022-10-01',
        salario_base: 3200.00,
        telefone: '(44) 98888-7777',
        observacoes: 'Em gozo de férias atualmente.',
        ferias_data_prevista: '2026-07-10', // Começou dia 10 de Julho
        ferias_dias: 15,
        ferias_status: 'andamento'
    },
    {
        id: 'emp-4',
        nome: 'Mariana Souza Cruz',
        cpf: '321.654.987-33',
        cargo: 'Assistente Administrativo',
        data_admissao: '2025-01-20',
        salario_base: 1800.00,
        telefone: '(44) 99777-6666',
        observacoes: 'Férias previstas para Setembro.',
        ferias_data_prevista: '2026-09-15', // ~55 dias a partir da data atual
        ferias_dias: 30,
        ferias_status: 'programada'
    }
];

const DEFAULT_RECEIPTS = [
    {
        id: 'rec-1',
        funcionario_id: 'emp-1',
        funcionario_nome: 'Kevin Eduardo',
        competencia: '06/2026',
        periodo: '01/06/2026 à 30/06/2026',
        data_emissao: '2026-06-30',
        vencimentos: [
            { descricao: 'Salário Base 01/06/2026 à 30/06/2026', valor: 1621.00, recorrente: true },
            { descricao: 'cesta', valor: 300.00, recorrente: true },
            { descricao: 'Hora-Extra', valor: 52.15, recorrente: false }
        ],
        descontos: [
            { descricao: 'vale', valor: 500.00, recorrente: false },
            { descricao: 'INSS', valor: 126.01, recorrente: true },
            { descricao: 'FALTAS', valor: 2.80, recorrente: false }
        ],
        valor_liquido: 1344.34,
        observacoes: 'Pagamento referente à competência Junho/2026.',
        created_at: '2026-06-30T17:00:00.000Z'
    }
];

// Helper: Inicializa banco de dados com dados padrão se estiver vazio (apenas modo offline)
function initializeDB() {
    if (!localStorage.getItem(KEYS.SETTINGS)) {
        localStorage.setItem(KEYS.SETTINGS, JSON.stringify(DEFAULT_SETTINGS));
    }
    if (!supabase) {
        if (!localStorage.getItem(KEYS.EMPLOYEES)) {
            localStorage.setItem(KEYS.EMPLOYEES, JSON.stringify(DEFAULT_EMPLOYEES));
        }
        if (!localStorage.getItem(KEYS.RECEIPTS)) {
            localStorage.setItem(KEYS.RECEIPTS, JSON.stringify(DEFAULT_RECEIPTS));
        }
    }
}

// Inicializar na importação
initializeDB();

// --- CONFIGURAÇÕES (SUPABASE + CACHE LOCAL) ---

function mapRemoteSettingsToApp(remote) {
    if (!remote) return { ...DEFAULT_SETTINGS };
    return {
        empresa_nome: remote.company_name || DEFAULT_SETTINGS.empresa_nome,
        empresa_cnpj: remote.cnpj || DEFAULT_SETTINGS.empresa_cnpj,
        empresa_cidade: remote.city || DEFAULT_SETTINGS.empresa_cidade,
        empresa_logo: remote.logo_data || '',
        cor_principal: remote.primary_color || DEFAULT_SETTINGS.cor_principal
    };
}

function isCustomLocalSettings(localSettings) {
    if (!localSettings) return false;
    return (
        (localSettings.empresa_nome && localSettings.empresa_nome !== DEFAULT_SETTINGS.empresa_nome) ||
        (localSettings.empresa_cnpj && localSettings.empresa_cnpj !== DEFAULT_SETTINGS.empresa_cnpj) ||
        (localSettings.empresa_cidade && localSettings.empresa_cidade !== DEFAULT_SETTINGS.empresa_cidade) ||
        Boolean(localSettings.empresa_logo) ||
        (localSettings.cor_principal && localSettings.cor_principal !== DEFAULT_SETTINGS.cor_principal)
    );
}

export async function getSettings() {
    if (supabase) {
        let session = null;
        try {
            const res = await supabase.auth.getSession();
            session = res.data.session;
        } catch (err) {
            console.error('[AUTH ERROR] Falha ao recuperar sessão para configurações:', err.message);
        }

        if (session) {
            try {
                const { data: remote, tableMissing } = await remoteDb.fetchCompanySettingsFromSupabase();
                if (!tableMissing) {
                    if (remote) {
                        const mapped = mapRemoteSettingsToApp(remote);
                        localStorage.setItem(KEYS.SETTINGS, JSON.stringify(mapped));
                        return mapped;
                    }

                    // Se ainda não há registro no servidor, migrar configurações locais customizadas automaticamente
                    if (!hasCheckedSettingsMigration) {
                        hasCheckedSettingsMigration = true;
                        const localRaw = localStorage.getItem(KEYS.SETTINGS);
                        const localParsed = localRaw ? JSON.parse(localRaw) : null;
                        if (isCustomLocalSettings(localParsed)) {
                            try {
                                const { data: { user } } = await supabase.auth.getUser();
                                if (user) {
                                    const migrated = await remoteDb.upsertCompanySettingsInSupabase({
                                        user_id: user.id,
                                        company_name: localParsed.empresa_nome || DEFAULT_SETTINGS.empresa_nome,
                                        cnpj: localParsed.empresa_cnpj || DEFAULT_SETTINGS.empresa_cnpj,
                                        city: localParsed.empresa_cidade || DEFAULT_SETTINGS.empresa_cidade,
                                        logo_data: localParsed.empresa_logo || null,
                                        primary_color: localParsed.cor_principal || DEFAULT_SETTINGS.cor_principal
                                    });
                                    const mapped = mapRemoteSettingsToApp(migrated);
                                    localStorage.setItem(KEYS.SETTINGS, JSON.stringify(mapped));
                                    console.log('[DB MIGRATION] Configurações migradas para o Supabase.');
                                    return mapped;
                                }
                            } catch (migErr) {
                                console.warn('[DB MIGRATION] Falha ao migrar configurações locais:', migErr.message);
                            }
                        }
                    }

                    return { ...DEFAULT_SETTINGS };
                }
            } catch (err) {
                console.error('[DB ERROR] Falha ao buscar configurações do Supabase:', err.message);
            }
        }
    }

    const data = localStorage.getItem(KEYS.SETTINGS);
    return data ? JSON.parse(data) : { ...DEFAULT_SETTINGS };
}

export async function saveSettings(settings) {
    if (supabase) {
        let session = null;
        try {
            const res = await supabase.auth.getSession();
            session = res.data.session;
        } catch (err) {
            console.error('[AUTH ERROR] Falha ao obter sessão para salvar configurações:', err.message);
        }

        if (session) {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) throw new Error('Sessão inválida ou expirada no Supabase.');

            const remotePayload = {
                user_id: user.id,
                company_name: settings.empresa_nome || DEFAULT_SETTINGS.empresa_nome,
                cnpj: settings.empresa_cnpj || DEFAULT_SETTINGS.empresa_cnpj,
                city: settings.empresa_cidade || DEFAULT_SETTINGS.empresa_cidade,
                logo_data: settings.empresa_logo || null,
                primary_color: settings.cor_principal || DEFAULT_SETTINGS.cor_principal
            };

            const savedRemote = await remoteDb.upsertCompanySettingsInSupabase(remotePayload);
            const mapped = mapRemoteSettingsToApp(savedRemote);
            localStorage.setItem(KEYS.SETTINGS, JSON.stringify(mapped));
            window.dispatchEvent(new CustomEvent('settingsChanged', { detail: mapped }));
            console.log('[DB STATUS] Configurações salvas com sucesso no Supabase.');
            return mapped;
        }
    }

    localStorage.setItem(KEYS.SETTINGS, JSON.stringify(settings));
    window.dispatchEvent(new CustomEvent('settingsChanged', { detail: settings }));
    return settings;
}

// --- FUNCIONÁRIOS ---

function showConnectionWarning(message) {
    console.warn(message);
    const banner = document.createElement('div');
    banner.className = 'connection-warning-banner';
    banner.style.cssText = `
        position: fixed;
        bottom: 20px;
        right: 20px;
        background-color: #f59e0b;
        color: white;
        padding: 12px 20px;
        border-radius: 4px;
        box-shadow: 0 4px 12px rgba(0,0,0,0.15);
        z-index: 10000;
        font-size: 0.85rem;
        font-family: sans-serif;
        display: flex;
        align-items: center;
        gap: 10px;
    `;
    banner.innerHTML = `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="flex-shrink: 0;"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>
        <span>${message}</span>
        <button style="background:none; border:none; color:white; cursor:pointer; font-weight:bold; font-size: 1.1rem; line-height: 1;" onclick="this.parentElement.remove()">&times;</button>
    `;
    document.body.appendChild(banner);
    setTimeout(() => {
        if (banner.parentElement) banner.remove();
    }, 6000);
}

export async function getEmployees() {
    // Verificar se existe cliente Supabase e sessão ativa
    if (supabase) {
        let session = null;
        try {
            const res = await supabase.auth.getSession();
            session = res.data.session;
        } catch (err) {
            console.error('[AUTH ERROR] Falha ao recuperar sessão:', err.message);
        }

        if (session) {
            try {
                const [remoteList, remoteVacations] = await Promise.all([
                    remoteDb.fetchEmployeesFromSupabase(),
                    remoteDb.fetchVacationsFromSupabase().catch(err => {
                        console.warn('[DB WARN] Falha ao buscar férias do Supabase:', err.message);
                        return [];
                    })
                ]);

                if (remoteList) {
                    console.log('[DB STATUS] Funcionários e férias sincronizados com sucesso.');
                    const localData = localStorage.getItem(KEYS.EMPLOYEES);
                    const localList = localData ? JSON.parse(localData) : [];

                    // Mapear última férias registrada por employee_id no Supabase
                    const vacationsByEmployee = new Map();
                    (remoteVacations || []).forEach(v => {
                        if (!vacationsByEmployee.has(v.employee_id)) {
                            vacationsByEmployee.set(v.employee_id, v);
                        }
                    });

                    // Migrar férias locais antigas (uma vez) para funcionários sem registro em public.vacations
                    if (!hasCheckedVacationMigration && localList.length > 0) {
                        hasCheckedVacationMigration = true;
                        try {
                            const { data: { user } } = await supabase.auth.getUser();
                            if (user) {
                                for (const remote of remoteList) {
                                    if (vacationsByEmployee.has(remote.id)) continue;
                                    const localItem = localList.find(l => l.id === remote.id || normalizeName(l.nome) === normalizeName(remote.name));
                                    if (localItem && localItem.ferias_data_prevista && /^\d{4}-\d{2}-\d{2}/.test(localItem.ferias_data_prevista)) {
                                        try {
                                            const migratedVac = await remoteDb.upsertVacationInSupabase(null, remote.id, {
                                                user_id: user.id,
                                                employee_id: remote.id,
                                                start_date: localItem.ferias_data_prevista.substring(0, 10),
                                                days: parseInt(localItem.ferias_dias, 10) || 30,
                                                status: VACATION_STATUS_TO_REMOTE[localItem.ferias_status] || 'pending',
                                                notes: null
                                            });
                                            if (migratedVac) {
                                                vacationsByEmployee.set(remote.id, migratedVac);
                                                console.log('[DB MIGRATION] Férias migradas para o Supabase:', remote.name);
                                            }
                                        } catch (vacMigErr) {
                                            console.warn('[DB MIGRATION] Erro ao migrar férias de', remote.name, vacMigErr.message);
                                        }
                                    }
                                }
                            }
                        } catch (authErr) {
                            console.warn('[DB MIGRATION] Falha ao verificar usuário para migração de férias:', authErr.message);
                        }
                    }

                    const syncedList = remoteList.map(remote => {
                        const vac = vacationsByEmployee.get(remote.id);
                        return {
                            id: remote.id,
                            nome: remote.name,
                            cpf: remote.cpf || '',
                            cargo: remote.job_title || '',
                            data_admissao: remote.admission_date || '',
                            salario_base: parseFloat(remote.base_salary || 0),
                            telefone: remote.phone || '',
                            observacoes: remote.notes || '',
                            created_at: remote.created_at,
                            updated_at: remote.updated_at,
                            ferias_id: vac?.id || '',
                            ferias_data_prevista: vac?.start_date ? String(vac.start_date).substring(0, 10) : '',
                            ferias_dias: vac?.days ? parseInt(vac.days, 10) : 30,
                            ferias_status: vac ? (VACATION_STATUS_FROM_REMOTE[vac.status] || 'pendente') : 'pendente'
                        };
                    });

                    // Atualizar cache
                    localStorage.setItem(KEYS.EMPLOYEES, JSON.stringify(syncedList));
                    return syncedList.sort((a, b) => a.nome.localeCompare(b.nome));
                }
            } catch (err) {
                console.error('[DB ERROR] Falha ao buscar funcionários do Supabase:', err.message);
                showConnectionWarning('Não foi possível sincronizar os dados com o Supabase. Exibindo cópia local do cache.');
                
                // Retornar cache local (nunca substituir o cache com lista vazia se der erro de conexão)
                const data = localStorage.getItem(KEYS.EMPLOYEES);
                const list = data ? JSON.parse(data) : [];
                return list.sort((a, b) => a.nome.localeCompare(b.nome));
            }
        }
    }
    
    // Modo offline completo (sem cliente Supabase ou sem login ativo)
    const data = localStorage.getItem(KEYS.EMPLOYEES);
    const list = data ? JSON.parse(data) : [];
    return list.sort((a, b) => a.nome.localeCompare(b.nome));
}

export async function getEmployeeById(id) {
    const data = localStorage.getItem(KEYS.EMPLOYEES);
    const list = data ? JSON.parse(data) : [];
    const emp = list.find(e => e.id === id);
    if (emp) return emp;

    // Se não estiver no cache local (ex.: novo navegador), sincronizar do servidor
    if (supabase) {
        const synced = await getEmployees();
        return synced.find(e => e.id === id) || null;
    }
    return null;
}

export async function saveEmployee(employee) {
    if (supabase) {
        let session = null;
        try {
            const res = await supabase.auth.getSession();
            session = res.data.session;
        } catch (err) {
            console.error('[AUTH ERROR] Falha ao obter sessão para salvar:', err.message);
        }

        if (session) {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) throw new Error('Sessão inválida ou expirada no Supabase.');
            
            const remoteData = {
                name: employee.nome,
                cpf: employee.cpf || null,
                job_title: employee.cargo || null,
                phone: employee.telefone || null,
                admission_date: employee.data_admissao || null,
                base_salary: employee.salario_base || 0,
                notes: employee.observacoes || null,
                user_id: user.id
            };
            
            let savedRemote;
            
            try {
                if (employee.id && isUuid(employee.id)) {
                    savedRemote = await remoteDb.updateEmployeeInSupabase(employee.id, remoteData);
                } else {
                    savedRemote = await remoteDb.insertEmployeeToSupabase(remoteData);
                    employee.id = savedRemote.id;
                }
                employee.created_at = savedRemote.created_at;
                employee.updated_at = savedRemote.updated_at;
                console.log('[DB STATUS] Funcionário salvo com sucesso no Supabase.');
            } catch (err) {
                console.error('[DB ERROR] Falha ao salvar no Supabase:', err.message);
                // Bloquear gravação local e lançar erro claro
                throw new Error('O banco de dados remoto está indisponível ou você não tem permissão para esta alteração. As alterações exigem uma conexão ativa.');
            }

            // Salvar/Atualizar ou limpar férias na tabela public.vacations
            try {
                if (employee.ferias_data_prevista && /^\d{4}-\d{2}-\d{2}/.test(employee.ferias_data_prevista)) {
                    const vacPayload = {
                        user_id: user.id,
                        employee_id: employee.id,
                        start_date: employee.ferias_data_prevista.substring(0, 10),
                        days: parseInt(employee.ferias_dias, 10) || 30,
                        status: VACATION_STATUS_TO_REMOTE[employee.ferias_status] || 'pending',
                        notes: null
                    };
                    const vacId = isUuid(employee.ferias_id) ? employee.ferias_id : null;
                    const savedVac = await remoteDb.upsertVacationInSupabase(vacId, employee.id, vacPayload);
                    if (savedVac) {
                        employee.ferias_id = savedVac.id;
                        employee.ferias_data_prevista = String(savedVac.start_date).substring(0, 10);
                        employee.ferias_dias = parseInt(savedVac.days, 10) || 30;
                        employee.ferias_status = VACATION_STATUS_FROM_REMOTE[savedVac.status] || 'pendente';
                        console.log('[DB STATUS] Férias salvas com sucesso no Supabase.');
                    }
                } else if (employee.ferias_data_prevista === '') {
                    await remoteDb.deleteVacationsByEmployeeFromSupabase(employee.id);
                    employee.ferias_id = '';
                }
            } catch (vacErr) {
                console.error('[DB ERROR] Funcionário salvo, mas erro ao salvar férias no Supabase:', vacErr.message);
                throw new Error('Funcionário salvo, mas houve erro ao salvar os dados de férias no servidor: ' + vacErr.message);
            }
            
            // Salvar no LocalStorage cache (somente após sucesso no Supabase)
            const data = localStorage.getItem(KEYS.EMPLOYEES);
            let list = data ? JSON.parse(data) : [];
            
            const index = list.findIndex(e => e.id === employee.id || e.nome === employee.nome);
            if (index !== -1) {
                list[index] = { ...list[index], ...employee };
            } else {
                list.push(employee);
            }
            
            localStorage.setItem(KEYS.EMPLOYEES, JSON.stringify(list));
            return employee;
        }
    }
    
    // Modo offline completo (sem Supabase ou sem login ativo)
    const data = localStorage.getItem(KEYS.EMPLOYEES);
    let list = data ? JSON.parse(data) : [];
    
    if (employee.id) {
        const index = list.findIndex(e => e.id === employee.id || e.nome === employee.nome);
        if (index !== -1) {
            list[index] = { ...list[index], ...employee };
        } else {
            list.push(employee);
        }
    } else {
        employee.id = 'emp_' + Math.random().toString(36).substr(2, 9);
        employee.created_at = new Date().toISOString();
        list.push(employee);
    }
    
    localStorage.setItem(KEYS.EMPLOYEES, JSON.stringify(list));
    return employee;
}

export async function deleteEmployee(id) {
    if (supabase) {
        let session = null;
        try {
            const res = await supabase.auth.getSession();
            session = res.data.session;
        } catch (err) {
            console.error('[AUTH ERROR] Falha ao obter sessão para excluir:', err.message);
        }

        if (session) {
            if (isUuid(id)) {
                try {
                    await remoteDb.deleteEmployeeFromSupabase(id);
                    console.log('[DB STATUS] Funcionário excluído com sucesso do Supabase.');
                } catch (err) {
                    console.error('[DB ERROR] Falha ao excluir no Supabase:', err.message);
                    // Bloquear exclusão local e lançar erro claro
                    throw new Error('O banco de dados remoto está indisponível ou este funcionário possui recibos vinculados no servidor.');
                }
            } else {
                console.log('[DB STATUS] Excluindo funcionário local herdado.');
            }
            
            // Remover do LocalStorage cache
            const data = localStorage.getItem(KEYS.EMPLOYEES);
            let list = data ? JSON.parse(data) : [];
            list = list.filter(e => e.id !== id);
            localStorage.setItem(KEYS.EMPLOYEES, JSON.stringify(list));
            return true;
        }
    }
    
    // Modo offline completo (sem Supabase ou sem login ativo)
    const data = localStorage.getItem(KEYS.EMPLOYEES);
    let list = data ? JSON.parse(data) : [];
    list = list.filter(e => e.id !== id);
    localStorage.setItem(KEYS.EMPLOYEES, JSON.stringify(list));
    return true;
}

// --- RECIBOS (SUPABASE + CACHE LOCAL) ---

function roundMoney(value) {
    return Math.round((Number(value) || 0) * 100) / 100;
}

function toValidIsoDate(year, month, day) {
    const y = parseInt(year, 10);
    const m = Math.min(12, Math.max(1, parseInt(month, 10)));
    const maxDay = new Date(y, m, 0).getDate();
    const d = Math.min(maxDay, Math.max(1, parseInt(day, 10)));
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function formatIsoToBR(isoDate) {
    if (!isoDate || typeof isoDate !== 'string') return '';
    const clean = isoDate.substring(0, 10);
    const parts = clean.split('-');
    if (parts.length !== 3) return isoDate;
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function parseCompetenciaInfo(receipt) {
    let year = null;
    let month = null;

    if (receipt.competencia && typeof receipt.competencia === 'string') {
        const compMatch = receipt.competencia.trim().match(/^(\d{1,2})\/(\d{4})$/);
        if (compMatch) {
            month = parseInt(compMatch[1], 10);
            year = parseInt(compMatch[2], 10);
        }
    }

    if ((!year || !month) && receipt.periodo && typeof receipt.periodo === 'string') {
        const periodMatch = receipt.periodo.match(/(\d{1,2})\/(\d{4})/);
        if (periodMatch) {
            month = parseInt(periodMatch[1], 10);
            year = parseInt(periodMatch[2], 10);
        }
    }

    if ((!year || !month) && receipt.data_emissao && typeof receipt.data_emissao === 'string') {
        const isoMatch = receipt.data_emissao.match(/^(\d{4})-(\d{2})/);
        if (isoMatch) {
            year = parseInt(isoMatch[1], 10);
            month = parseInt(isoMatch[2], 10);
        }
    }

    if (!year || !month || month < 1 || month > 12) {
        const today = new Date();
        year = today.getFullYear();
        month = today.getMonth() + 1;
    }

    const mm = String(month).padStart(2, '0');
    const yyyy = String(year).padStart(4, '0');
    return {
        year,
        month,
        reference_month: `${yyyy}-${mm}-01`,
        competencia: `${mm}/${yyyy}`
    };
}

function parsePeriodDates(receipt, year, month) {
    if (receipt.periodo && typeof receipt.periodo === 'string') {
        const matches = [...receipt.periodo.matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4})/g)];
        if (matches.length >= 2) {
            const start = toValidIsoDate(matches[0][3], matches[0][2], matches[0][1]);
            const end = toValidIsoDate(matches[1][3], matches[1][2], matches[1][1]);
            return { period_start: start, period_end: end };
        }
    }

    const lastDay = new Date(year, month, 0).getDate();
    return {
        period_start: toValidIsoDate(year, month, 1),
        period_end: toValidIsoDate(year, month, lastDay)
    };
}

function parseIssueDate(receipt, fallbackIso) {
    if (receipt.data_emissao && typeof receipt.data_emissao === 'string') {
        const trimmed = receipt.data_emissao.trim();
        const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (isoMatch) {
            return toValidIsoDate(isoMatch[1], isoMatch[2], isoMatch[3]);
        }
        const brMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
        if (brMatch) {
            return toValidIsoDate(brMatch[3], brMatch[2], brMatch[1]);
        }
    }
    return fallbackIso || new Date().toISOString().split('T')[0];
}

function mapRemoteReceiptToApp(remote, fallbackEmployeeName = '') {
    const items = Array.isArray(remote.receipt_items)
        ? [...remote.receipt_items].sort((a, b) => (a.display_order || 0) - (b.display_order || 0))
        : [];

    const vencimentos = [];
    const descontos = [];
    const adiantamentos = [];

    items.forEach(item => {
        const mapped = {
            id: item.id,
            descricao: item.description || '',
            valor: parseFloat(item.amount || 0),
            recorrente: Boolean(item.is_recurring)
        };
        if (item.item_type === 'earning') {
            vencimentos.push(mapped);
        } else if (item.item_type === 'deduction') {
            descontos.push(mapped);
        } else if (item.item_type === 'advance') {
            adiantamentos.push(mapped);
        }
    });

    let competencia = '';
    if (remote.reference_month) {
        const parts = String(remote.reference_month).substring(0, 10).split('-');
        if (parts.length >= 2) {
            competencia = `${parts[1]}/${parts[0]}`;
        }
    }

    const periodo = (remote.period_start && remote.period_end)
        ? `${formatIsoToBR(remote.period_start)} à ${formatIsoToBR(remote.period_end)}`
        : '';

    const receiptType = remote.receipt_type || 'payroll';
    const employeeName = remote.employees?.name || fallbackEmployeeName || '';

    return {
        id: remote.id,
        funcionario_id: remote.employee_id,
        funcionario_nome: employeeName,
        tipo_recibo: receiptType,
        receipt_type: receiptType,
        competencia,
        periodo,
        data_emissao: remote.issue_date ? String(remote.issue_date).substring(0, 10) : '',
        vencimentos,
        descontos,
        adiantamentos,
        total_vencimentos: parseFloat(remote.total_earnings || 0),
        total_descontos: parseFloat(remote.total_deductions || 0),
        valor_liquido: parseFloat(remote.net_amount || 0),
        observacoes: remote.notes || '',
        source_receipt_id: remote.source_receipt_id || null,
        created_at: remote.created_at,
        updated_at: remote.updated_at
    };
}

function buildRemoteReceiptPayload(receipt, userId, resolvedEmployeeId) {
    const { year, month, reference_month } = parseCompetenciaInfo(receipt);
    const { period_start, period_end } = parsePeriodDates(receipt, year, month);
    const issue_date = parseIssueDate(receipt, period_end);
    const receiptType = (receipt.tipo_recibo === 'advance' || receipt.receipt_type === 'advance')
        ? 'advance'
        : 'payroll';

    const itemsData = [];
    let totalEarnings = 0;
    let totalDeductions = 0;
    let netAmount = 0;

    if (receiptType === 'advance') {
        const sourceAdvance = (Array.isArray(receipt.adiantamentos) && receipt.adiantamentos.length > 0)
            ? receipt.adiantamentos
            : (Array.isArray(receipt.vencimentos) ? receipt.vencimentos : []);

        sourceAdvance.forEach((item, idx) => {
            const desc = (item.descricao || '').trim();
            const val = roundMoney(item.valor);
            if (!desc && val === 0) return;
            totalEarnings = roundMoney(totalEarnings + val);
            itemsData.push({
                item_type: 'advance',
                description: desc || 'Adiantamento salarial',
                amount: val,
                is_recurring: item.recorrente !== undefined ? Boolean(item.recorrente) : true,
                display_order: idx
            });
        });

        totalDeductions = 0;
        netAmount = totalEarnings;
    } else {
        const vencimentos = Array.isArray(receipt.vencimentos) ? receipt.vencimentos : [];
        const descontos = Array.isArray(receipt.descontos) ? receipt.descontos : [];

        vencimentos.forEach((item, idx) => {
            const desc = (item.descricao || '').trim();
            const val = roundMoney(item.valor);
            if (!desc && val === 0) return;
            totalEarnings = roundMoney(totalEarnings + val);
            itemsData.push({
                item_type: 'earning',
                description: desc || 'Vencimento',
                amount: val,
                is_recurring: item.recorrente !== undefined ? Boolean(item.recorrente) : true,
                display_order: idx
            });
        });

        descontos.forEach((item, idx) => {
            const desc = (item.descricao || '').trim();
            const val = roundMoney(item.valor);
            if (!desc && val === 0) return;
            totalDeductions = roundMoney(totalDeductions + val);
            itemsData.push({
                item_type: 'deduction',
                description: desc || 'Desconto',
                amount: val,
                is_recurring: item.recorrente !== undefined ? Boolean(item.recorrente) : false,
                display_order: idx
            });
        });

        netAmount = roundMoney(totalEarnings - totalDeductions);
    }

    const sourceIdCandidate = receipt.source_receipt_id || receipt.origemReciboId || null;

    const receiptData = {
        user_id: userId,
        employee_id: resolvedEmployeeId,
        reference_month,
        period_start,
        period_end,
        issue_date,
        total_earnings: totalEarnings,
        total_deductions: totalDeductions,
        net_amount: netAmount,
        notes: receipt.observacoes || null,
        source_receipt_id: isUuid(sourceIdCandidate) ? sourceIdCandidate : null,
        receipt_type: receiptType
    };

    return { receiptData, itemsData };
}

function resolveEmployeeForReceipt(receipt, employeesList) {
    if (!Array.isArray(employeesList) || employeesList.length === 0) {
        return null;
    }

    const targetNormName = normalizeName(receipt.funcionario_nome);

    // 1. Se funcionario_id é UUID, verificar correspondência na lista sincronizada
    if (isUuid(receipt.funcionario_id)) {
        const byId = employeesList.find(e => e.id === receipt.funcionario_id);
        if (byId) {
            // Se o usuário digitou manualmente o nome exato de outro funcionário sem usar o autocomplete
            if (targetNormName && normalizeName(byId.nome) !== targetNormName) {
                const byExactName = employeesList.find(e => normalizeName(e.nome) === targetNormName);
                if (byExactName) return byExactName;
            }
            return byId;
        }
    }

    // 2. Fallback: procurar pelo nome normalizado
    if (targetNormName) {
        const byName = employeesList.find(e => normalizeName(e.nome) === targetNormName);
        if (byName) return byName;
    }

    return null;
}

function isUntouchedDefaultReceipt(rec) {
    return rec && rec.id === 'rec-1' && rec.created_at === '2026-06-30T17:00:00.000Z' && rec.funcionario_nome === 'Kevin Eduardo';
}

async function migrateLocalReceiptsIfNeeded(remoteReceipts) {
    if (hasCheckedReceiptMigration) return false;
    if (pendingReceiptMigration) return pendingReceiptMigration;

    pendingReceiptMigration = (async () => {
        try {
            const rawLocal = localStorage.getItem(KEYS.RECEIPTS);
            if (!rawLocal) {
                hasCheckedReceiptMigration = true;
                return false;
            }

            const localList = JSON.parse(rawLocal);
            if (!Array.isArray(localList) || localList.length === 0) {
                hasCheckedReceiptMigration = true;
                return false;
            }

            // Recibos locais antigos (sem UUID do Supabase e que não são o exemplo padrão intocado)
            const localToMigrate = localList.filter(r => r && !isUuid(r.id) && !isUntouchedDefaultReceipt(r));
            if (localToMigrate.length === 0) {
                hasCheckedReceiptMigration = true;
                return false;
            }

            // Criar backup de segurança antes de qualquer migração
            if (!localStorage.getItem(KEYS.RECEIPTS_BACKUP)) {
                localStorage.setItem(KEYS.RECEIPTS_BACKUP, rawLocal);
            }

            const { data: { user } } = await supabase.auth.getUser();
            if (!user) {
                return false;
            }

            const employeesList = await getEmployees();
            const existingKeys = new Set(
                (remoteReceipts || []).map(r => `${r.employee_id}|${String(r.reference_month).substring(0, 7)}|${r.receipt_type || 'payroll'}`)
            );

            let migratedCount = 0;
            const unmigrated = [];

            for (const localRec of localToMigrate) {
                try {
                    const matchedEmp = resolveEmployeeForReceipt(localRec, employeesList);
                    if (!matchedEmp || !isUuid(matchedEmp.id)) {
                        console.warn('[DB MIGRATION] Funcionário não encontrado no Supabase para recibo local:', localRec.funcionario_nome, localRec.competencia);
                        unmigrated.push(localRec);
                        continue;
                    }

                    const { receiptData, itemsData } = buildRemoteReceiptPayload(localRec, user.id, matchedEmp.id);
                    const key = `${receiptData.employee_id}|${receiptData.reference_month.substring(0, 7)}|${receiptData.receipt_type}`;

                    // Não sobrescrever recibos que já existem no servidor
                    if (existingKeys.has(key)) {
                        continue;
                    }

                    await remoteDb.upsertReceiptInSupabase(null, receiptData, itemsData);
                    existingKeys.add(key);
                    migratedCount++;
                } catch (err) {
                    console.error('[DB MIGRATION] Erro ao migrar recibo local:', localRec.funcionario_nome, localRec.competencia, err.message);
                    unmigrated.push(localRec);
                }
            }

            if (unmigrated.length > 0) {
                localStorage.setItem(KEYS.RECEIPTS_UNMIGRATED, JSON.stringify(unmigrated));
            } else {
                localStorage.removeItem(KEYS.RECEIPTS_UNMIGRATED);
            }

            hasCheckedReceiptMigration = true;
            if (migratedCount > 0) {
                console.log(`[DB MIGRATION] ${migratedCount} recibo(s) migrado(s) do navegador para o Supabase com sucesso.`);
                return true;
            }
            return false;
        } catch (err) {
            console.error('[DB MIGRATION] Erro geral na migração de recibos locais:', err.message);
            return false;
        } finally {
            pendingReceiptMigration = null;
        }
    })();

    return pendingReceiptMigration;
}

function sortReceiptsDesc(list) {
    return list.sort((a, b) => new Date(b.data_emissao || b.created_at || 0) - new Date(a.data_emissao || a.created_at || 0));
}

export async function getReceipts() {
    if (supabase) {
        let session = null;
        try {
            const res = await supabase.auth.getSession();
            session = res.data.session;
        } catch (err) {
            console.error('[AUTH ERROR] Falha ao recuperar sessão para recibos:', err.message);
        }

        if (session) {
            try {
                let remoteList = await remoteDb.fetchReceiptsFromSupabase();
                if (remoteList) {
                    const didMigrate = await migrateLocalReceiptsIfNeeded(remoteList);
                    if (didMigrate) {
                        remoteList = await remoteDb.fetchReceiptsFromSupabase();
                    }

                    const mappedList = (remoteList || []).map(r => mapRemoteReceiptToApp(r));
                    const sortedList = sortReceiptsDesc(mappedList);

                    // Atualizar cache local somente após resposta válida do servidor
                    localStorage.setItem(KEYS.RECEIPTS, JSON.stringify(sortedList));
                    console.log(`[DB STATUS] ${sortedList.length} recibo(s) sincronizado(s) com o Supabase.`);
                    return sortedList;
                }
            } catch (err) {
                console.error('[DB ERROR] Falha ao buscar recibos do Supabase:', err.message);
                showConnectionWarning('Não foi possível sincronizar os recibos com o Supabase. Exibindo cópia local do cache.');

                const data = localStorage.getItem(KEYS.RECEIPTS);
                const list = data ? JSON.parse(data) : [];
                return sortReceiptsDesc(list);
            }
        }
    }

    // Modo offline completo (sem Supabase ou sem login ativo)
    const data = localStorage.getItem(KEYS.RECEIPTS);
    const list = data ? JSON.parse(data) : [];
    return sortReceiptsDesc(list);
}

export async function getReceiptById(id) {
    if (supabase && isUuid(id)) {
        let session = null;
        try {
            const res = await supabase.auth.getSession();
            session = res.data.session;
        } catch (err) {
            console.error('[AUTH ERROR] Falha ao recuperar sessão para buscar recibo:', err.message);
        }

        if (session) {
            try {
                const remote = await remoteDb.fetchReceiptByIdFromSupabase(id);
                if (remote) {
                    return mapRemoteReceiptToApp(remote);
                }
            } catch (err) {
                console.error('[DB ERROR] Falha ao buscar recibo por ID no Supabase:', err.message);
            }
        }
    }

    const data = localStorage.getItem(KEYS.RECEIPTS);
    const list = data ? JSON.parse(data) : [];
    const receipt = list.find(r => r.id === id);
    return receipt || null;
}

export async function saveReceipt(receipt) {
    if (supabase) {
        let session = null;
        try {
            const res = await supabase.auth.getSession();
            session = res.data.session;
        } catch (err) {
            console.error('[AUTH ERROR] Falha ao obter sessão para salvar recibo:', err.message);
        }

        if (session) {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) throw new Error('Sessão inválida ou expirada no Supabase.');

            const employeesList = await getEmployees();
            const matchedEmployee = resolveEmployeeForReceipt(receipt, employeesList);

            if (!matchedEmployee || !isUuid(matchedEmployee.id)) {
                throw new Error('Funcionário não encontrado no cadastro do servidor. Selecione um funcionário cadastrado na lista antes de salvar o recibo.');
            }

            const { receiptData, itemsData } = buildRemoteReceiptPayload(receipt, user.id, matchedEmployee.id);
            const existingUuid = isUuid(receipt.id) ? receipt.id : null;

            let savedRemote;
            try {
                savedRemote = await remoteDb.upsertReceiptInSupabase(existingUuid, receiptData, itemsData);
                console.log('[DB STATUS] Recibo salvo com sucesso no Supabase:', savedRemote.id);
            } catch (err) {
                console.error('[DB ERROR] Falha ao salvar recibo no Supabase:', err.message);
                throw new Error(err.message || 'O banco de dados remoto está indisponível. Não foi possível salvar o recibo no servidor.');
            }

            const savedAppReceipt = mapRemoteReceiptToApp(savedRemote, matchedEmployee.nome);

            // Atualizar cache local somente após sucesso no Supabase
            const data = localStorage.getItem(KEYS.RECEIPTS);
            let list = data ? JSON.parse(data) : [];
            const index = list.findIndex(r => r.id === savedAppReceipt.id);
            if (index !== -1) {
                list[index] = savedAppReceipt;
            } else {
                list.push(savedAppReceipt);
            }
            localStorage.setItem(KEYS.RECEIPTS, JSON.stringify(sortReceiptsDesc(list)));

            return savedAppReceipt;
        }
    }

    // Modo offline completo (sem Supabase ou sem login ativo)
    const data = localStorage.getItem(KEYS.RECEIPTS);
    let list = data ? JSON.parse(data) : [];
    
    if (receipt.id) {
        const index = list.findIndex(r => r.id === receipt.id);
        if (index !== -1) {
            list[index] = { ...list[index], ...receipt };
        } else {
            list.push(receipt);
        }
    } else {
        receipt.id = 'rec_' + Math.random().toString(36).substr(2, 9);
        receipt.created_at = new Date().toISOString();
        list.push(receipt);
    }
    
    localStorage.setItem(KEYS.RECEIPTS, JSON.stringify(list));
    return receipt;
}

export async function deleteReceipt(id) {
    if (supabase) {
        let session = null;
        try {
            const res = await supabase.auth.getSession();
            session = res.data.session;
        } catch (err) {
            console.error('[AUTH ERROR] Falha ao obter sessão para excluir recibo:', err.message);
        }

        if (session) {
            if (isUuid(id)) {
                try {
                    await remoteDb.deleteReceiptFromSupabase(id);
                    console.log('[DB STATUS] Recibo excluído com sucesso do Supabase:', id);
                } catch (err) {
                    console.error('[DB ERROR] Falha ao excluir recibo no Supabase:', err.message);
                    throw new Error('O banco de dados remoto está indisponível ou você não tem permissão para esta exclusão.');
                }
            }

            const data = localStorage.getItem(KEYS.RECEIPTS);
            let list = data ? JSON.parse(data) : [];
            list = list.filter(r => r.id !== id);
            localStorage.setItem(KEYS.RECEIPTS, JSON.stringify(list));
            return true;
        }
    }

    // Modo offline completo (sem Supabase ou sem login ativo)
    const data = localStorage.getItem(KEYS.RECEIPTS);
    let list = data ? JSON.parse(data) : [];
    list = list.filter(r => r.id !== id);
    localStorage.setItem(KEYS.RECEIPTS, JSON.stringify(list));
    return true;
}
