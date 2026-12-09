begin;

-- Abrir un expediente llama a security_record. PostgREST necesita usar
-- una transacción de escritura para guardar el evento case_accessed.
alter function public.admin_phase4_security_case(uuid) volatile;
notify pgrst, 'reload schema';

commit;
