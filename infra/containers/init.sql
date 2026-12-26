\set ON_ERROR_STOP on
\getenv app_secret YUKIVIEW_APP_PASS
\getenv app_role YUKIVIEW_ROLE
\getenv app_db POSTGRES_DB
CREATE ROLE :"app_role" LOGIN NOSUPERUSER PASSWORD :'app_secret';
ALTER DATABASE :"app_db" OWNER TO :"app_role";
GRANT ALL ON SCHEMA public TO :"app_role";
