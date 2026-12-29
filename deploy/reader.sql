\getenv reader_password FEDER_DB_PASSWORD
CREATE ROLE feder_reader LOGIN PASSWORD :'reader_password';
