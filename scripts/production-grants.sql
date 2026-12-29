\getenv password RUNTIME_PASSWORD
SELECT format('CREATE ROLE pilot_app LOGIN PASSWORD %L', :'password')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pilot_app')
\gexec

-- A changed runtime password must be rotated deliberately, never on every restart.
GRANT CONNECT ON DATABASE pilot TO pilot_app;
GRANT USAGE ON SCHEMA public TO pilot_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO pilot_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pilot_app;
REVOKE ALL ON TABLE public._prisma_migrations FROM pilot_app;
