'use strict';

const { z } = require('zod');

const idempotencyKeySchema = z
  .string({
    required_error: 'Idempotency-Key header is required',
  })
  .trim()
  .min(8, 'Idempotency-Key must be at least 8 characters')
  .max(128, 'Idempotency-Key must be at most 128 characters')
  .regex(
    /^[a-zA-Z0-9._:-]+$/,
    'Idempotency-Key may contain only alphanumeric, dot, underscore, colon, or hyphen characters'
  );

const loginSchema = z
  .object({
    email: z.string().trim().email().max(320),
    password: z.string().min(6).max(200),
  })
  .strict();

const signupSchema = z
  .object({
    email: z
      .string()
      .trim()
      .email()
      .max(320)
      .refine(
        (val) =>
          val.toLowerCase().endsWith('@example.test') ||
          val.toLowerCase().endsWith('.example.test'),
        'Only synthetic *.example.test email addresses are allowed'
      ),
    password: z.string().min(8).max(200),
    displayName: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

const createProductSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(2000).optional(),
    thumbnailName: z
      .string()
      .trim()
      .max(120)
      .regex(/^[a-zA-Z0-9._ -]+$/, 'Invalid thumbnail filename')
      .optional(),
    thumbnailBytes: z
      .number()
      .int()
      .min(0)
      .max(10 * 1024 * 1024, 'Thumbnail metadata exceeds 10 MB limit')
      .optional(),
    thumbnailMime: z
      .enum(['image/jpeg', 'image/png', 'image/webp'])
      .optional(),
    adBrief: z.string().trim().max(2000).optional(),
  })
  .strict();

const generateVideoSchema = z
  .object({
    productId: z.string().uuid().optional().nullable(),
    productName: z.string().trim().min(1).max(120).optional(),
    productDescription: z.string().trim().max(2000).optional(),
    thumbnailName: z
      .string()
      .trim()
      .max(120)
      .regex(/^[a-zA-Z0-9._ -]+$/, 'Invalid thumbnail filename')
      .optional(),
    thumbnailBytes: z
      .number()
      .int()
      .min(0)
      .max(10 * 1024 * 1024)
      .optional(),
    thumbnailMime: z
      .enum(['image/jpeg', 'image/png', 'image/webp'])
      .optional(),
    adBrief: z
      .string()
      .trim()
      .min(10, 'Ad brief must be at least 10 characters')
      .max(2000, 'Ad brief must be at most 2000 characters'),
    aspectRatio: z.enum(['16:9', '9:16', '1:1']).default('16:9').optional(),
    targetDurationSec: z.number().int().min(10).max(60).default(15).optional(),
  })
  .strict();

const catalogQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(50).default(1),
  pageSize: z.coerce.number().int().min(1).max(12).default(6),
  category: z
    .enum(['beverage', 'stationery', 'education', 'home', 'apparel', 'art'])
    .optional(),
});

const reconcileBodySchema = z
  .object({
    ttlMinutes: z.number().int().min(1).max(1440).optional(),
  })
  .strict();

module.exports = {
  idempotencyKeySchema,
  loginSchema,
  signupSchema,
  createProductSchema,
  generateVideoSchema,
  catalogQuerySchema,
  reconcileBodySchema,
};
