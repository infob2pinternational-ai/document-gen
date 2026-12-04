-- Booking calendar: the fleet lived only in each browser under ids like
-- 'res-van-3side', which the uuid resource_id column rejects, so no booking
-- could be saved (bookings table was empty). This adds the calendar fleet
-- as shared rows with fixed ids, and the booking fields the form collects.

ALTER TABLE public.resources ADD COLUMN IF NOT EXISTS category text;
ALTER TABLE public.resources ADD COLUMN IF NOT EXISTS location text;

INSERT INTO public.resources (id, company_id, name, type, category, description, location, is_active) VALUES
 ('b2b0f1ee-0000-4000-8000-000000000001', NULL, '3 Side LED Van', 'LED Van Advertising', 'LED Van Advertising', '3-sided LED screen advertising van with generator & onboard sound', 'Kerala Fleet', true),
 ('b2b0f1ee-0000-4000-8000-000000000002', NULL, '2 Side LED Van', 'LED Van Advertising', 'LED Van Advertising', '2-sided high-brightness LED screen van with sound system', 'Kerala Fleet', true),
 ('b2b0f1ee-0000-4000-8000-000000000003', NULL, 'Single Side LED Van', 'LED Van Advertising', 'LED Van Advertising', 'Single-sided mobile LED display van for targeted promotions', 'Kerala Fleet', true),
 ('b2b0f1ee-0000-4000-8000-000000000004', NULL, '3 Side LED Truck', 'LED Van Advertising', 'LED Van Advertising', 'Heavy commercial 3-sided LED display truck with hydraulic stage', 'Kerala Fleet', true),
 ('b2b0f1ee-0000-4000-8000-000000000005', NULL, 'LED Wall', 'LED Wall', 'LED Wall', 'Modular high-definition indoor & outdoor LED video wall with truss rigging', 'Central Warehouse (Thrissur)', true),
 ('b2b0f1ee-0000-4000-8000-000000000006', NULL, 'Lookwalker', 'Lookwalker', 'Lookwalker', 'Illuminated mobile walking billboards with dedicated brand promoter crew', 'Kerala Fleet', true)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS booking_number text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS company_name text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS customer_phone text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS lead_number text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS service_required text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS vehicle_service_type text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS location text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS number_of_days integer;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS assigned_staff_email text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS driver_or_operator text;
