-- THF · versión 5: una pieza puede estar en varias colecciones, varias categorías y varios lugares de la Bitácora.
-- Dialecto SQLite; src/lib/schema.js tiene la misma migración para PostgreSQL (Supabase).
-- products.collection_id / category_id / place_id se conservan como el valor PRINCIPAL (migas de pan, etiqueta, cupones antiguos).
-- in_bitacora: la pieza puede verse o no en la Bitácora del inicio sin dejar de estar en su colección.
-- Los datos existentes se copian solos (seed.js → seedV5): ninguna pieza, precio, receta ni pedido cambia.
CREATE TABLE product_collections ( product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE, collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE, sort INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (product_id, collection_id) );
CREATE INDEX idx_product_collections_col ON product_collections(collection_id);
CREATE TABLE product_categories ( product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE, category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE, sort INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (product_id, category_id) );
CREATE INDEX idx_product_categories_cat ON product_categories(category_id);
CREATE TABLE product_places ( product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE, place_id INTEGER NOT NULL REFERENCES places(id) ON DELETE CASCADE, sort INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (product_id, place_id) );
CREATE INDEX idx_product_places_place ON product_places(place_id);
ALTER TABLE products ADD COLUMN in_bitacora INTEGER NOT NULL DEFAULT 1;
-- Etiqueta de la tarjeta (Bajo pedido, Pre orden, Oferta, Exclusivo…): la escribe la marca, con su color. Vacía = no se muestra.
ALTER TABLE products ADD COLUMN tag_text TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN tag_bg TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN tag_fg TEXT NOT NULL DEFAULT '';
-- Textos de la cabecera de cada colección, editables en el panel (antes estaban fijos en el diseño)
ALTER TABLE collections ADD COLUMN meta_items TEXT NOT NULL DEFAULT '';
ALTER TABLE collections ADD COLUMN cta_text TEXT NOT NULL DEFAULT '';
ALTER TABLE collections ADD COLUMN note TEXT NOT NULL DEFAULT '';
ALTER TABLE collections ADD COLUMN link_text TEXT NOT NULL DEFAULT '';
ALTER TABLE collections ADD COLUMN link_url TEXT NOT NULL DEFAULT '';
-- Fotos pequeñas sobre la tarjeta y la cabecera de una colección (el collage de Candy Girl), editables en su colección
ALTER TABLE collections ADD COLUMN collage_media_1 INTEGER;
ALTER TABLE collections ADD COLUMN collage_media_2 INTEGER;
ALTER TABLE collections ADD COLUMN collage_media_3 INTEGER;
ALTER TABLE collections ADD COLUMN collage_media_4 INTEGER;
-- Banners y textos de las páginas (Panel → Tienda → Banners y páginas): solo lo que la marca cambió. Sin filas = el diseño aprobado tal cual.
CREATE TABLE site_content ( key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL );
