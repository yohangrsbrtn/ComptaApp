-- Plan de paiement (NULL = mensuel, sinon nombre d'échéances) et mois offerts (clés "MOIS-ANNEE").
alter table compta_clients add column if not exists nb_echeances int;
alter table compta_clients add column if not exists mois_gratuits jsonb not null default '[]'::jsonb;
