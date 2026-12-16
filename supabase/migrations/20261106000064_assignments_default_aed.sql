-- Every Ziina link is in AED, so a GBP default meant no link could ever match a quote.
alter table public.assignments alter column currency set default 'AED';
alter table public.assignment_financials alter column currency set default 'AED';
