import { z } from 'zod';
import { countryByCode } from './countries';

const countryCode = z
  .string()
  .refine((code) => !!countryByCode(code), 'Select a known country.');
export const WorkAuthorizationSchema = z
  .object({
    countryCode,
    authorizedToWork: z.boolean().nullable(),
    requiresSponsorshipNow: z.boolean().nullable(),
    requiresSponsorshipInFuture: z.boolean().nullable(),
  })
  .strict();
export type WorkAuthorization = z.infer<typeof WorkAuthorizationSchema>;
export const WorkAuthorizationsSchema = z
  .array(WorkAuthorizationSchema)
  .max(249)
  .refine(
    (rows) => new Set(rows.map((row) => row.countryCode)).size === rows.length,
    'One authorization record per country.'
  );

const publicLink = z
  .string()
  .trim()
  .max(500)
  .url()
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        ['http:', 'https:'].includes(url.protocol) &&
        !url.username &&
        !url.password
      );
    } catch {
      return false;
    }
  }, 'Enter an HTTP(S) profile URL.');

export const CandidateProfileInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    firstName: z.string().trim().min(1).max(120).nullable().optional(),
    lastName: z.string().trim().min(1).max(120).nullable().optional(),
    email: z.string().trim().email().max(254).nullable().optional(),
    phone: z.string().trim().min(1).max(50).nullable().optional(),
    phoneCountryCode: countryCode
      .refine(
        (code) => !!countryByCode(code)?.phoneCode,
        'Select a country with a calling code.'
      )
      .nullable()
      .optional(),
    residenceCountryCode: countryCode.nullable().optional(),
    workAuthorizations: WorkAuthorizationsSchema.optional(),
    linkedinUrl: publicLink.nullable().optional(),
    githubUrl: publicLink.nullable().optional(),
    headline: z.string().trim().max(200).nullable(),
    location: z.string().trim().max(120).nullable(),
    yearsOfExperience: z.number().int().min(0).max(70).nullable(),
    skills: z
      .object({
        primary: z.array(z.string().trim().min(1).max(60)).max(50),
        secondary: z.array(z.string().trim().min(1).max(60)).max(50),
      })
      .strict(),
    preferences: z
      .object({
        targetTitles: z.array(z.string().trim().min(1).max(120)).max(30),
        workplaceTypes: z.array(z.enum(['REMOTE', 'HYBRID', 'ONSITE'])).min(1),
        employmentTypes: z
          .array(z.enum(['FULL_TIME', 'CONTRACT', 'PART_TIME']))
          .min(1),
        minimumBaseSalary: z
          .number()
          .int()
          .nonnegative()
          .max(10000000)
          .nullable(),
        preferredIndustries: z.array(z.string().trim().min(1).max(100)).max(30),
        excludedCompanies: z.array(z.string().trim().min(1).max(120)).max(100),
      })
      .strict(),
  })
  .strict();

export type CandidateProfileInput = z.infer<typeof CandidateProfileInputSchema>;
