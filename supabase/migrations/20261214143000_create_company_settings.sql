-- 20261214143000_create_company_settings.sql
-- Migration para armazenar configurações da empresa e tema no Supabase

CREATE TABLE IF NOT EXISTS public.company_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    company_name TEXT NOT NULL DEFAULT 'ESTAMPARIA JL LTDA - ME',
    cnpj TEXT NOT NULL DEFAULT '25.140.946/0001-84',
    city TEXT NOT NULL DEFAULT 'Sarandi-PR',
    logo_data TEXT,
    primary_color TEXT NOT NULL DEFAULT '#1e3f20',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT unique_company_settings_user UNIQUE(user_id)
);

-- Trigger para atualizar updated_at
DROP TRIGGER IF EXISTS trigger_update_company_settings_updated_at ON public.company_settings;
CREATE TRIGGER trigger_update_company_settings_updated_at
BEFORE UPDATE ON public.company_settings
FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Índice por user_id
CREATE INDEX IF NOT EXISTS idx_company_settings_user_id ON public.company_settings(user_id);

-- Ativação do RLS
ALTER TABLE public.company_settings ENABLE ROW LEVEL SECURITY;

-- Políticas de Segurança (acesso restrito ao próprio user_id)
DROP POLICY IF EXISTS select_company_settings_policy ON public.company_settings;
CREATE POLICY select_company_settings_policy ON public.company_settings
    FOR SELECT TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS insert_company_settings_policy ON public.company_settings;
CREATE POLICY insert_company_settings_policy ON public.company_settings
    FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS update_company_settings_policy ON public.company_settings;
CREATE POLICY update_company_settings_policy ON public.company_settings
    FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS delete_company_settings_policy ON public.company_settings;
CREATE POLICY delete_company_settings_policy ON public.company_settings
    FOR DELETE TO authenticated USING (user_id = auth.uid());

-- Grants (apenas usuários autenticados)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.company_settings TO authenticated;
REVOKE ALL ON public.company_settings FROM anon;
