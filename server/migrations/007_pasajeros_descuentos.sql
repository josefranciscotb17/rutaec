-- 007 · Datos para calcular la categoría en el servidor (HU-41). Son datos personales sensibles (LOPDP, ver HU-45).
ALTER TABLE passengers ADD COLUMN birth_date TEXT CHECK (birth_date IS NULL OR birth_date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]');
ALTER TABLE passengers ADD COLUMN conadis_number TEXT;
ALTER TABLE fares ADD COLUMN ant_reference TEXT;
