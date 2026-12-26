\set ON_ERROR_STOP on
\getenv app_secret COCKPIT_APP_PASS
CREATE ROLE cockpit_app LOGIN NOSUPERUSER PASSWORD :'app_secret';
ALTER DATABASE cockpit_dev OWNER TO cockpit_app;
GRANT ALL ON SCHEMA public TO cockpit_app;
