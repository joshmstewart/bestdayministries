REVOKE ALL ON public.email_request_log FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.email_request_log_id_seq FROM anon, authenticated;