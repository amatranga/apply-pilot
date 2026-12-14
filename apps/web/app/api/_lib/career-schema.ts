import { z } from 'zod';

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');
const required = z.string().trim().min(1).max(20000);
const optional = z.string().trim().max(20000);
const technologies = z.array(z.string().trim().min(1).max(200)).max(100);

export const schemas = {
  experience: z
    .object({
      employer: required,
      title: required,
      startDate: month,
      endDate: month.nullable(),
      responsibilities: optional,
    })
    .strict()
    .refine((v) => !v.endDate || v.endDate >= v.startDate, {
      message: 'End month must not precede start month',
      path: ['endDate'],
    }),
  accomplishments: z
    .object({
      workExperienceId: required,
      title: required,
      context: optional,
      contribution: required,
      outcome: optional,
      technologies: technologies,
    })
    .strict(),
  education: z
    .object({
      institution: required,
      degree: required,
      fieldOfStudy: optional,
      startDate: month,
      endDate: month.nullable(),
    })
    .strict()
    .refine((v) => !v.endDate || v.endDate >= v.startDate, {
      message: 'End month must not precede start month',
      path: ['endDate'],
    }),
  projects: z
    .object({
      name: required,
      description: optional,
      contribution: required,
      technologies: technologies,
      url: z
        .string()
        .trim()
        .url()
        .max(2000)
        .refine((value) => /^https?:\/\//i.test(value), 'Use HTTP or HTTPS')
        .nullable(),
    })
    .strict(),
  certifications: z
    .object({
      name: required,
      issuer: required,
      issuedDate: month,
      expirationDate: month.nullable(),
    })
    .strict()
    .refine((v) => !v.expirationDate || v.expirationDate >= v.issuedDate, {
      message: 'End month must not precede start month',
      path: ['expirationDate'],
    }),
  resumes: z
    .object({
      name: required,
      targetRole: optional,
      summary: optional,
      content: required,
    })
    .strict(),
};
export type Resource = keyof typeof schemas;
export function isResource(value: string): value is Resource {
  return Object.prototype.hasOwnProperty.call(schemas, value);
}
