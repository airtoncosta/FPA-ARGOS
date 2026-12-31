-- =========================================================
-- ARGOS v11 — NUVEM COMPARTILHADA APAC & OCI (RSINTESE APAC)
-- Armazenamento centralizado no Supabase para visualização da equipe
-- e controle restrito (baixar original / editar / excluir) para ADM e Francileide.
-- Execute uma única vez no SQL Editor do Supabase.
-- =========================================================

CREATE TABLE IF NOT EXISTS public.arquivos_apac_oci (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    fingerprint TEXT NOT NULL UNIQUE,
    nome_arquivo VARCHAR(255) NOT NULL,
    tamanho_bytes BIGINT NOT NULL DEFAULT 0,
    municipio_nome VARCHAR(150),
    uf VARCHAR(10),
    cnes_principal VARCHAR(20),
    estabelecimentos JSONB DEFAULT '[]'::jsonb,
    competencia VARCHAR(20),
    competencia_iso VARCHAR(20),
    bdsia VARCHAR(50),
    data_geracao VARCHAR(20),
    hora_geracao VARCHAR(20),
    total_paginas INTEGER NOT NULL DEFAULT 0,
    total_continuacoes INTEGER NOT NULL DEFAULT 0,
    total_apacs INTEGER NOT NULL DEFAULT 0,
    total_procedimentos INTEGER NOT NULL DEFAULT 0,
    val_aprovado NUMERIC(14,2) NOT NULL DEFAULT 0,
    val_glosado NUMERIC(14,2) NOT NULL DEFAULT 0,
    integridade_falhas INTEGER NOT NULL DEFAULT 0,
    conteudo_base64 TEXT NOT NULL,
    importado_por_username VARCHAR(255) NOT NULL,
    importado_por_nome VARCHAR(255) NOT NULL,
    importado_em TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    atualizado_em TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_arquivos_apac_oci_comp ON public.arquivos_apac_oci(competencia_iso);
CREATE INDEX IF NOT EXISTS idx_arquivos_apac_oci_cnes ON public.arquivos_apac_oci(cnes_principal);
CREATE INDEX IF NOT EXISTS idx_arquivos_apac_oci_atualizado ON public.arquivos_apac_oci(atualizado_em DESC);

-- RLS ativado sem políticas abertas para anon: acesso controlado exclusivamente via RPCs SECURITY DEFINER
ALTER TABLE public.arquivos_apac_oci ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.arquivos_apac_oci FROM anon;

DROP POLICY IF EXISTS "Arquivos APAC leitura autenticados" ON public.arquivos_apac_oci;
CREATE POLICY "Arquivos APAC leitura autenticados"
    ON public.arquivos_apac_oci FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "Arquivos APAC escrita ADM ou Francileide" ON public.arquivos_apac_oci;
CREATE POLICY "Arquivos APAC escrita ADM ou Francileide"
    ON public.arquivos_apac_oci FOR ALL TO authenticated
    USING (
        (auth.jwt() ->> 'role') = 'ADM'
        OR lower(coalesce(auth.jwt() ->> 'username', auth.jwt() ->> 'email', '')) IN ('airton', 'francileide', 'francileide@fpa.gov.br')
    )
    WITH CHECK (
        (auth.jwt() ->> 'role') = 'ADM'
        OR lower(coalesce(auth.jwt() ->> 'username', auth.jwt() ->> 'email', '')) IN ('airton', 'francileide', 'francileide@fpa.gov.br')
    );

-- Helper: valida usuário ativo para visualização
CREATE OR REPLACE FUNCTION public.fn_is_active_argos_user(p_username TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uname TEXT := lower(trim(coalesce(p_username, '')));
BEGIN
    IF auth.role() = 'authenticated' THEN
        RETURN TRUE;
    END IF;
    IF v_uname = '' THEN
        RETURN FALSE;
    END IF;
    IF v_uname IN ('airton', 'francileide') THEN
        RETURN TRUE;
    END IF;
    RETURN EXISTS (
        SELECT 1
        FROM public.usuarios u
        WHERE (lower(trim(u.username)) = v_uname OR lower(trim(u.email)) = v_uname)
          AND upper(trim(coalesce(u.status, 'ATIVO'))) NOT IN ('BLOQUEADO', 'INATIVO')
    );
END;
$$;

-- Helper: valida se é ADM ou Francileide (únicos autorizados a importar/editar/baixar .OUT/excluir)
CREATE OR REPLACE FUNCTION public.fn_is_apac_manager(p_username TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uname TEXT := lower(trim(coalesce(p_username, '')));
BEGIN
    IF (auth.jwt() ->> 'role') = 'ADM'
       OR lower(coalesce(auth.jwt() ->> 'username', '')) IN ('airton', 'francileide') THEN
        RETURN TRUE;
    END IF;
    IF v_uname = '' THEN
        RETURN FALSE;
    END IF;
    IF v_uname IN ('airton', 'francileide') THEN
        RETURN TRUE;
    END IF;
    RETURN EXISTS (
        SELECT 1
        FROM public.usuarios u
        WHERE (lower(trim(u.username)) = v_uname OR lower(trim(u.email)) = v_uname)
          AND upper(trim(coalesce(u.status, 'ATIVO'))) NOT IN ('BLOQUEADO', 'INATIVO')
          AND (
              upper(trim(coalesce(u.role, ''))) = 'ADM'
              OR lower(trim(u.username)) IN ('airton', 'francileide')
          )
    );
END;
$$;

-- 1. Salvar ou atualizar arquivo APAC/OCI (upsert por fingerprint) — exclusivo ADM e Francileide
CREATE OR REPLACE FUNCTION public.fn_salvar_arquivo_apac_oci(
    p_fingerprint TEXT,
    p_nome_arquivo TEXT,
    p_tamanho_bytes BIGINT,
    p_municipio_nome TEXT,
    p_uf TEXT,
    p_cnes_principal TEXT,
    p_estabelecimentos JSONB,
    p_competencia TEXT,
    p_competencia_iso TEXT,
    p_bdsia TEXT,
    p_data_geracao TEXT,
    p_hora_geracao TEXT,
    p_total_paginas INTEGER,
    p_total_continuacoes INTEGER,
    p_total_apacs INTEGER,
    p_total_procedimentos INTEGER,
    p_val_aprovado NUMERIC,
    p_val_glosado NUMERIC,
    p_integridade_falhas INTEGER,
    p_conteudo_base64 TEXT,
    p_username TEXT,
    p_nome_usuario TEXT
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_row public.arquivos_apac_oci%ROWTYPE;
BEGIN
    IF NOT public.fn_is_apac_manager(p_username) THEN
        RAISE EXCEPTION 'Acesso negado: apenas ADM e Francileide podem enviar ou atualizar arquivos APAC/OCI.'
            USING ERRCODE = '42501';
    END IF;

    INSERT INTO public.arquivos_apac_oci (
        fingerprint, nome_arquivo, tamanho_bytes, municipio_nome, uf, cnes_principal,
        estabelecimentos, competencia, competencia_iso, bdsia, data_geracao, hora_geracao,
        total_paginas, total_continuacoes, total_apacs, total_procedimentos,
        val_aprovado, val_glosado, integridade_falhas, conteudo_base64,
        importado_por_username, importado_por_nome, importado_em, atualizado_em
    ) VALUES (
        p_fingerprint, p_nome_arquivo, COALESCE(p_tamanho_bytes, 0), p_municipio_nome, p_uf, p_cnes_principal,
        COALESCE(p_estabelecimentos, '[]'::jsonb), p_competencia, p_competencia_iso, p_bdsia, p_data_geracao, p_hora_geracao,
        COALESCE(p_total_paginas, 0), COALESCE(p_total_continuacoes, 0), COALESCE(p_total_apacs, 0), COALESCE(p_total_procedimentos, 0),
        COALESCE(p_val_aprovado, 0), COALESCE(p_val_glosado, 0), COALESCE(p_integridade_falhas, 0), p_conteudo_base64,
        p_username, COALESCE(NULLIF(trim(p_nome_usuario), ''), p_username), now(), now()
    )
    ON CONFLICT (fingerprint) DO UPDATE SET
        nome_arquivo = EXCLUDED.nome_arquivo,
        tamanho_bytes = EXCLUDED.tamanho_bytes,
        municipio_nome = EXCLUDED.municipio_nome,
        uf = EXCLUDED.uf,
        cnes_principal = EXCLUDED.cnes_principal,
        estabelecimentos = EXCLUDED.estabelecimentos,
        competencia = EXCLUDED.competencia,
        competencia_iso = EXCLUDED.competencia_iso,
        bdsia = EXCLUDED.bdsia,
        data_geracao = EXCLUDED.data_geracao,
        hora_geracao = EXCLUDED.hora_geracao,
        total_paginas = EXCLUDED.total_paginas,
        total_continuacoes = EXCLUDED.total_continuacoes,
        total_apacs = EXCLUDED.total_apacs,
        total_procedimentos = EXCLUDED.total_procedimentos,
        val_aprovado = EXCLUDED.val_aprovado,
        val_glosado = EXCLUDED.val_glosado,
        integridade_falhas = EXCLUDED.integridade_falhas,
        conteudo_base64 = EXCLUDED.conteudo_base64,
        importado_por_username = EXCLUDED.importado_por_username,
        importado_por_nome = EXCLUDED.importado_por_nome,
        atualizado_em = now()
    RETURNING * INTO v_row;

    RETURN json_build_object(
        'id', v_row.id,
        'fingerprint', v_row.fingerprint,
        'nome_arquivo', v_row.nome_arquivo,
        'tamanho_bytes', v_row.tamanho_bytes,
        'competencia', v_row.competencia,
        'importado_por_username', v_row.importado_por_username,
        'importado_por_nome', v_row.importado_por_nome,
        'importado_em', v_row.importado_em,
        'atualizado_em', v_row.atualizado_em
    );
END;
$$;

-- 2. Listar catálogo (somente metadados — rápido e disponível para visualização da equipe)
CREATE OR REPLACE FUNCTION public.fn_listar_arquivos_apac_oci(p_username TEXT DEFAULT NULL)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_result JSON;
BEGIN
    IF p_username IS NOT NULL AND NOT public.fn_is_active_argos_user(p_username) THEN
        RAISE EXCEPTION 'Sessão inválida ou usuário inativo.' USING ERRCODE = '42501';
    END IF;

    SELECT json_agg(json_build_object(
        'id', a.id,
        'fingerprint', a.fingerprint,
        'nome_arquivo', a.nome_arquivo,
        'tamanho_bytes', a.tamanho_bytes,
        'municipio_nome', a.municipio_nome,
        'uf', a.uf,
        'cnes_principal', a.cnes_principal,
        'estabelecimentos', a.estabelecimentos,
        'competencia', a.competencia,
        'competencia_iso', a.competencia_iso,
        'bdsia', a.bdsia,
        'data_geracao', a.data_geracao,
        'hora_geracao', a.hora_geracao,
        'total_paginas', a.total_paginas,
        'total_continuacoes', a.total_continuacoes,
        'total_apacs', a.total_apacs,
        'total_procedimentos', a.total_procedimentos,
        'val_aprovado', a.val_aprovado,
        'val_glosado', a.val_glosado,
        'integridade_falhas', a.integridade_falhas,
        'importado_por_username', a.importado_por_username,
        'importado_por_nome', a.importado_por_nome,
        'importado_em', a.importado_em,
        'atualizado_em', a.atualizado_em
    ) ORDER BY a.atualizado_em DESC, a.importado_em DESC) INTO v_result
    FROM public.arquivos_apac_oci a;

    RETURN COALESCE(v_result, '[]'::json);
END;
$$;

-- 3. Baixar ou carregar arquivo completo sob demanda
-- p_modo = 'view' (qualquer usuário ativo para visualizar painel) | 'download' (apenas ADM e Francileide)
CREATE OR REPLACE FUNCTION public.fn_baixar_arquivo_apac_oci(
    p_id UUID,
    p_username TEXT,
    p_modo TEXT DEFAULT 'download'
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_row public.arquivos_apac_oci%ROWTYPE;
BEGIN
    IF coalesce(lower(trim(p_modo)), 'download') = 'view' THEN
        IF NOT public.fn_is_active_argos_user(p_username) THEN
            RAISE EXCEPTION 'Acesso negado: faça login com um usuário ativo para visualizar.' USING ERRCODE = '42501';
        END IF;
    ELSE
        IF NOT public.fn_is_apac_manager(p_username) THEN
            RAISE EXCEPTION 'Acesso negado: apenas ADM e Francileide podem baixar ou rebaixar o arquivo original.' USING ERRCODE = '42501';
        END IF;
    END IF;

    SELECT * INTO v_row FROM public.arquivos_apac_oci WHERE id = p_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Arquivo APAC/OCI não encontrado na nuvem.' USING ERRCODE = 'P0002';
    END IF;

    RETURN json_build_object(
        'id', v_row.id,
        'fingerprint', v_row.fingerprint,
        'nome_arquivo', v_row.nome_arquivo,
        'tamanho_bytes', v_row.tamanho_bytes,
        'competencia', v_row.competencia,
        'competencia_iso', v_row.competencia_iso,
        'bdsia', v_row.bdsia,
        'conteudo_base64', v_row.conteudo_base64,
        'importado_por_username', v_row.importado_por_username,
        'importado_por_nome', v_row.importado_por_nome,
        'importado_em', v_row.importado_em,
        'atualizado_em', v_row.atualizado_em
    );
END;
$$;

-- 4. Excluir arquivo da nuvem — exclusivo ADM e Francileide
CREATE OR REPLACE FUNCTION public.fn_excluir_arquivo_apac_oci(
    p_id UUID,
    p_username TEXT
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_deleted public.arquivos_apac_oci%ROWTYPE;
BEGIN
    IF NOT public.fn_is_apac_manager(p_username) THEN
        RAISE EXCEPTION 'Acesso negado: apenas ADM e Francileide podem excluir arquivos APAC/OCI.'
            USING ERRCODE = '42501';
    END IF;

    DELETE FROM public.arquivos_apac_oci WHERE id = p_id RETURNING * INTO v_deleted;
    IF NOT FOUND THEN
        RETURN json_build_object('deleted', false, 'reason', 'NOT_FOUND');
    END IF;

    RETURN json_build_object(
        'deleted', true,
        'id', v_deleted.id,
        'fingerprint', v_deleted.fingerprint,
        'nome_arquivo', v_deleted.nome_arquivo
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_is_active_argos_user(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_is_apac_manager(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_salvar_arquivo_apac_oci(
    TEXT, TEXT, BIGINT, TEXT, TEXT, TEXT, JSONB, TEXT, TEXT, TEXT, TEXT, TEXT,
    INTEGER, INTEGER, INTEGER, INTEGER, NUMERIC, NUMERIC, INTEGER, TEXT, TEXT, TEXT
) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_listar_arquivos_apac_oci(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_baixar_arquivo_apac_oci(UUID, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_excluir_arquivo_apac_oci(UUID, TEXT) TO anon, authenticated;
