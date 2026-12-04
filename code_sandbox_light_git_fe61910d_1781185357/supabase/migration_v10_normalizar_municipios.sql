-- =========================================================
-- ARGOS v10 — Normalização de Municípios & Prevenção de Duplicatas
-- Impede duplicatas por acentuação (ex: Rosário vs ROSARIO)
-- e remove registros truncados órfãos sem produção vinculada.
-- =========================================================

CREATE OR REPLACE FUNCTION public.fn_normalize_municipio_key(p_txt TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT upper(trim(translate(
        coalesce(p_txt, ''),
        'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñ',
        'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNn'
    )));
$$;

CREATE OR REPLACE FUNCTION public.fn_registrar_municipio(p_nome TEXT, p_uf TEXT)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
    v_id UUID;
    v_normalized_nome TEXT;
    v_normalized_uf TEXT;
BEGIN
    v_normalized_nome := public.fn_normalize_municipio_key(p_nome);
    v_normalized_uf := upper(trim(p_uf));

    SELECT m.id INTO v_id
    FROM public.municipios_sistema m
    WHERE upper(trim(m.uf)) = v_normalized_uf
      AND public.fn_normalize_municipio_key(m.nome) = v_normalized_nome
    ORDER BY
      CASE WHEN EXISTS (SELECT 1 FROM public.producao_sia p WHERE p.municipio_id = m.id) THEN 0 ELSE 1 END,
      m.criado_em ASC
    LIMIT 1;

    IF v_id IS NULL THEN
        INSERT INTO public.municipios_sistema (nome, uf)
        VALUES (v_normalized_nome, v_normalized_uf)
        RETURNING id INTO v_id;
    END IF;

    RETURN v_id;
END;
$$;

-- Limpar registros truncados órfãos (sem nenhuma produção SIA vinculada)
DELETE FROM public.municipios_sistema m
WHERE (m.nome LIKE 'SMS-%' OR length(trim(m.uf)) <> 2 OR upper(trim(m.uf)) IN ('JO', 'RA'))
  AND NOT EXISTS (SELECT 1 FROM public.producao_sia p WHERE p.municipio_id = m.id);

-- Otimizar fn_carregar_historico_logos com subquery LIMIT antes de json_agg (evita timeout em históricos grandes)
CREATE OR REPLACE FUNCTION public.fn_carregar_historico_logos(p_municipio_id UUID)
RETURNS JSON
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
    v_result JSON;
BEGIN
    SELECT json_agg(sub ORDER BY sub.criado_em DESC) INTO v_result
    FROM (
        SELECT DISTINCT ON (l.logo_base64) l.id, l.municipio_id, l.logo_base64, l.ativa, l.criado_em
        FROM public.logomarcas_municipio l
        WHERE l.municipio_id = p_municipio_id
          AND l.logo_base64 LIKE 'data:image/%'
        ORDER BY l.logo_base64, l.criado_em DESC
        LIMIT 12
    ) sub;
    RETURN COALESCE(v_result, '[]'::json);
END;
$$;
