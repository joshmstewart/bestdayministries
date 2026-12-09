CREATE TABLE public.email_request_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  function_name text NOT NULL,
  ip_hash text,
  email_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT ALL ON public.email_request_log TO service_role;

ALTER TABLE public.email_request_log ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.email_request_log IS 'Rate-limit log for public email functions. Hashes only; no policies on purpose: service role only.';

CREATE INDEX email_request_log_ip_idx ON public.email_request_log (function_name, ip_hash, created_at);
CREATE INDEX email_request_log_email_idx ON public.email_request_log (function_name, email_hash, created_at);
CREATE INDEX email_request_log_created_idx ON public.email_request_log (created_at);

CREATE OR REPLACE FUNCTION public.record_email_request(
  _function_name text,
  _ip_hash text,
  _email_hash text,
  _max_requests integer DEFAULT 5,
  _window_minutes integer DEFAULT 15
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  ip_count integer := 0;
  email_count integer := 0;
  window_start timestamptz := now() - make_interval(mins => _window_minutes);
BEGIN
  -- Old rows are removed after a day, without a schedule.
  DELETE FROM public.email_request_log WHERE created_at < now() - interval '1 day';

  IF _ip_hash IS NOT NULL THEN
    SELECT count(*) INTO ip_count FROM public.email_request_log
    WHERE function_name = _function_name AND ip_hash = _ip_hash AND created_at > window_start;
  END IF;

  IF _email_hash IS NOT NULL THEN
    SELECT count(*) INTO email_count FROM public.email_request_log
    WHERE function_name = _function_name AND email_hash = _email_hash AND created_at > window_start;
  END IF;

  -- Every request is recorded, refused ones included.
  INSERT INTO public.email_request_log (function_name, ip_hash, email_hash)
  VALUES (_function_name, _ip_hash, _email_hash);

  -- Allowed while there are at most _max_requests in the window, counting this one.
  RETURN ip_count < _max_requests AND email_count < _max_requests;
END;
$$;

REVOKE ALL ON FUNCTION public.record_email_request(text, text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_email_request(text, text, text, integer, integer) TO service_role;