-- Cap the seeded referral counts at 2 (was 4): 3 marraines at 2 filleules,
-- 6 at 1, everyone else at 0. A real signup now takes first place from
-- 3 filleules (previously 5), the top 5 from 2, the top 10 from 1 —
-- first place becomes a launch-weekend goal, not an end-of-campaign one.
-- Counts are derived (referred_by links between seed rows), so this
-- rewires the links: marraines = the 9 oldest seeds, filleules = the 12
-- youngest (disjoint by construction), deterministic on re-run.

update public.leads set referred_by = null where is_seed;

update public.leads l
set referred_by = m.ref_code
from (
  select id, row_number() over (order by created_at desc) as rn
  from public.leads where is_seed
) f
join (
  select ref_code, row_number() over (order by created_at asc) as rn
  from public.leads where is_seed
) m on m.rn = case
    when f.rn between 1 and 2 then 1
    when f.rn between 3 and 4 then 2
    when f.rn between 5 and 6 then 3
    when f.rn between 7 and 12 then f.rn - 3
  end
where l.id = f.id and f.rn <= 12;
